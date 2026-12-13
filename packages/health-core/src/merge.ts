/**
 * Conflict-free merge of two RoadmapFile revisions (implementation plan §5.3).
 *
 * `SyncManager.save()` does optimistic-concurrency read-merge-write: read the
 * remote file, merge it with the local working copy, write back with a version
 * precondition. This module is the pure, deterministic MERGE — no I/O, no clock
 * reads (caller injects `now`/`deviceId`), heavily unit-tested.
 *
 * Convergence guarantee: merge is deterministic and symmetric in its inputs, so
 * two devices that have seen the same set of writes compute the SAME file —
 * regardless of who merges whom. The pieces:
 *
 *  - measurements & labValues  → append-only, slot-keyed by (metric, day). Exactly
 *    one `active` row survives per slot (newest createdAt); everyone else is
 *    flipped to `entered-in-error`. Status is MONOTONIC (active→error, never back),
 *    so a correction seen by one device is never undone by the other.
 *  - medications / supplements / reminderPreferences → current-state, keyed by
 *    their natural key, last-write-wins: the newer edit by clock time, the
 *    lamport counter only on a tie (`cmpClock`, US-10 AC8).
 *  - profile / screenings → singletons, the same LWW field by field
 *    (`mergeFields`).
 *  - medicationHistory / supplementHistory / documents → append-only logs, union
 *    by (id, content); documents also OR the `deleted` tombstone.
 *  - screeningHistory → append-only, slot-keyed by (screening, method, date),
 *    one active row per slot, as the slotted arrays.
 *  - recommendationSnapshots → deduped by date.
 *  - erasedRows → ids union; every listed row goes from both sides first.
 *  - meta.lamport → max(local, remote) + 1, capped at MAX_COUNTER (US-10 AC8b).
 *
 * SECOND-WRITER THREAT MODEL: local-first means the user can open and hand-edit
 * `health-roadmap.json`, and AI agents with filesystem tools now write it too.
 * That writer is sloppy or confused, not sophisticated — full adversarial
 * hardening (trusted time, signatures) is out of scope. So the invariants that
 * used to hold only because `RoadmapStore` was the sole writer are ENFORCED at
 * the file boundary instead of assumed:
 *
 *  - `migrate.ts` enforces type/range sanity on the clocks and timestamps.
 *  - Row immutability is enforced HERE, by `unionRows`, on every append-only
 *    array. An id reused with DIFFERENT content is
 *    not an in-place edit of a clinical row, it is two rows.
 *
 * What is still ASSUMED, because the data model says so: the current-state
 * lists (medications, supplements, reminderPreferences) and the singletons
 * (profile, screenings, reminderOptIn) are last-write-wins, so a second writer
 * CAN overwrite them — the clock sanity in `migrate.ts` only guarantees the
 * user can overwrite them back. `correctsId` links are never verified: a
 * quarantined row can take the base id a chain points at.
 */
import {
  recordSchemaVersion,
  type ErasedRows,
  type RoadmapFile, type RowArray,
  type FileMeasurement,
  type FileLabValue,
  type FileMedication, type FileMedicationRecord, type FileMedicationDecision,
  type FileSupplement,
  type FileReminderPreference,
  type FileDocument,
  type RoadmapProfile,
  type FileScreenings,
  type FileScreeningTest,
} from './roadmap-file';
import { isFoldRow, labRowSlot } from './core-rows';
import { cmpStr, latestStamp, mergeByKey, stampInstant } from './record-time';
import { mergeOptIn } from './reminder-rows';
import { mergeMedicationRecords, mergeDocuments, mergeScreeningHistory, mergeSlotted, mergeSnapshots, unionLog } from './merge-rows';
import { mergeFields } from './merge-fields';
// The time and stamp primitives live in record-time.ts; these keep the old import paths working.
export { cmpStr, dayOf, daysBetween, laterStamp, latestDayOnEarth, latestStamp, localDay, stampInstant } from './record-time';

/**
 * Ceiling for the file's counters (`meta.lamport`, `meta.eraseEpoch`) — far
 * above any real value (they tick once per write) and far below
 * MAX_SAFE_INTEGER, so the `+ 1` increments that order writes always advance.
 * migrate() clamps what it reads to this; a merge must not write past it, or
 * verify-after-write compares the clamped re-read with a larger lamport and
 * every save fails as a conflict storm (US-10 AC8b).
 */
export const MAX_COUNTER = 1e12;

/** The merged file's lamport: past both copies, but never past the ceiling. */
function nextLamport(local: number, remote: number): number {
  return Math.min(Math.max(local, remote) + 1, MAX_COUNTER);
}

export interface MergeOptions {
  /** This device's id — stamped as the merge author on the result. */
  deviceId: string;
  /** ISO 8601 wall-clock for the merged file's meta.updatedAt. */
  now: string;
}

/**
 * The id a row's original was written under: `baseIdOf` with the `#si`
 * conversion, `#core` fold and `#mv-` move suffixes stripped too, so an
 * erase that lists a row takes its quarantined copies, its unit conversion,
 * its fold into a core value and its moved copy with it (US-09 AC23, US-66
 * AC5, US-04 AC5a).
 */
export function rootIdOf(id: string): string {
  return id.replace(/(?:#dup-[0-9a-f]{8}|#si|#core|#mv-[0-9a-f]{8})+$/, '');
}

/**
 * The arrays whose rows carry an id, and the stamp that says when each row was
 * written. One table, so a new array is added here and nowhere else: an erase
 * lists these rows, and the merge drops them by it (US-09 AC23).
 * `reminderPreferences` and `recommendationSnapshots` are absent on purpose:
 * they carry no id, and the epoch gate gives them to the winner whole.
 */
const ROW_STAMPS = {
  measurements: (r: FileMeasurement) => r.createdAt,
  labValues: (r: FileLabValue) => r.createdAt,
  documents: (r: FileDocument) => r.addedAt,
  medications: (r: FileMedication) => r.updatedAt,
  medicationHistory: (r: FileMedication) => r.updatedAt,
  supplements: (r: FileSupplement) => r.updatedAt,
  supplementHistory: (r: FileSupplement) => r.updatedAt,
  medicationRecords: (r: FileMedicationRecord) => r.createdAt,
  medicationDecisions: (r: FileMedicationDecision) => r.createdAt,
  screeningHistory: (r: FileScreeningTest) => r.createdAt,
} as const satisfies Record<RowArray, (r: never) => string>; // every row array, from roadmap-file.ts (lead A1-3)

type StampedArray = keyof typeof ROW_STAMPS;

/**
 * The arrays whose stamp is a true creation time, the only ones `erasedAt`
 * rescues past an erase that listed nothing (US-09 AC20, AC23). The rest are
 * stamped by `updatedAt`, which a stale copy bumps on a row that predates the
 * erase (a removed supplement, a statin cascade), so their stamp is no proof
 * the row was created after it. Provider medicine rows stay out too: two
 * phones give one provider version one id at two import times, and the merged
 * row takes its status and link from both, so no single time says which side
 * of the erase it belongs to (US-78 AC4). They are read again from the source.
 */
const CREATED_STAMPS: readonly StampedArray[] = ['measurements', 'labValues', 'documents', 'screeningHistory', 'medicationDecisions'];

/** The root an app from before US-04 AC5a gives a row: only `#dup-…`, `#si`
 *  and `#core` stripped, so a moved row's is its own id. */
function rootBeforeMoveOf(id: string): string {
  return id.replace(/(?:#dup-[0-9a-f]{8}|#si|#core)+$/, '');
}

/** The root id of every row in the file: what an erase made now would list
 *  (US-09 AC23). A row whose id is not a string has no root, and is skipped.
 *  A moved row is listed under its own id too, as an app from before US-04
 *  AC5a roots it, so that app drops it. */
export function rowRootIds(file: RoadmapFile): string[] {
  return (Object.keys(ROW_STAMPS) as StampedArray[]).flatMap((key) =>
    (file[key] as Array<{ id: unknown }>).flatMap((row) => (typeof row.id === 'string'
      ? [...new Set([rootIdOf(row.id), rootBeforeMoveOf(row.id)])]
      : [])));
}

/** `file` without the rows `listed` names, from every array that carries ids;
 *  the same object when it names none (US-09 AC23). A row goes if its root is
 *  the root of a listed id. An app from before US-04 AC5a lists a moved row
 *  whose original is gone under the moved row's own id, `X#mv-A`; reducing
 *  that to `X` also takes `X#mv-B`, the same test moved again on a copy that
 *  had not seen the erase (Codex review of PR #337). The list itself keeps
 *  the older spelling, so that app still reads it. */
export function withoutListed(file: RoadmapFile, listed: ReadonlySet<string>): RoadmapFile {
  if (listed.size === 0) return file;
  const roots = new Set([...listed].map(rootIdOf));
  const out: Record<string, unknown> = { ...file };
  for (const key of Object.keys(ROW_STAMPS) as StampedArray[]) {
    out[key] = (file[key] as Array<{ id: unknown }>).filter((row) => typeof row.id !== 'string' || !roots.has(rootIdOf(row.id)));
  }
  return out as unknown as RoadmapFile;
}

/**
 * The merged erase list (US-09 AC23). The ids always union. Across the gate
 * the winner's `fromEpoch` stands, and a winner with no list gives
 * `eraseEpoch + 1`: the ids stay, and the list claims nothing. At equal
 * epochs an absent list may be a separate erase at that epoch that listed
 * nothing, so it claims nothing there either; of two lists the larger
 * `fromEpoch` stands, because it claims less.
 */
/** Whether the file's list claims its own epoch's erase (`fromEpoch` at or
 *  below `eraseEpoch`); `eraseEpoch + 1` claims nothing (US-09 AC23). */
function listsThisEpoch(file: RoadmapFile): boolean {
  return file.erasedRows !== undefined && file.erasedRows.fromEpoch <= (file.meta.eraseEpoch ?? 0);
}

export function mergeErasedRows(local: RoadmapFile, remote: RoadmapFile): ErasedRows | undefined {
  const [a, b] = [local.erasedRows, remote.erasedRows];
  if (!a && !b) return undefined;
  const ids = [...new Set([...(a?.ids ?? []), ...(b?.ids ?? [])])].sort(cmpStr);
  const [epochA, epochB] = [local.meta.eraseEpoch ?? 0, remote.meta.eraseEpoch ?? 0];
  if (epochA === epochB) return { fromEpoch: a && b ? Math.max(a.fromEpoch, b.fromEpoch) : epochA + 1, ids };
  const [winner, epoch] = epochA > epochB ? [a, epochA] : [b, epochB];
  return { fromEpoch: winner ? winner.fromEpoch : epoch + 1, ids };
}

/**
 * What the losing side of the epoch gate may bring to the winner: its rows
 * that `admit` passes, and nothing else. The result is the winner's file plus
 * those rows. The caller then runs the ordinary equal-epoch merge, which puts
 * them through the same slot, key and union rules as any other row: no slot
 * ends with two active rows, no id lands twice, and the erase itself still
 * stands.
 *
 * Taking the non-row fields from the winner is what makes this safe. `profile`,
 * `screenings` and `reminderOptIn` are single last-write-wins objects, so a
 * copy that predates the erase could otherwise win one of them on its stale
 * clock and resurrect it; `reminderPreferences` and `recommendationSnapshots`
 * carry no id an erase could list; `meta` (epoch, lamport, clocks) is the
 * winner's by definition. None of them travel — an edit to the profile or the
 * screening answers on the losing copy is still lost to the gate.
 *
 * Returns null when nothing passes, so the gate returns the winner untouched.
 */
function rowsSince(
  loser: RoadmapFile,
  winner: RoadmapFile,
  admit: (key: StampedArray, stamp: string) => boolean,
): RoadmapFile | null {
  const kept: Record<string, unknown[]> = {};
  let wrote = false;
  // Carry rescued clocks into the file's last-write anchor so migration
  // does not rewind rescued mutable updatedAt stamps. Immutable createdAt
  // and addedAt are preserved regardless of this anchor.
  let latest = winner.meta.updatedAt;
  for (const key of Object.keys(ROW_STAMPS) as StampedArray[]) {
    const stamp = ROW_STAMPS[key] as (row: unknown) => string;
    // A row with no string id has no identity to merge on (US-09 AC23).
    const rows = (loser[key] as Array<{ id: unknown }>).filter((row) => typeof row.id === 'string' && admit(key, stamp(row)));
    for (const row of rows) if (stampInstant(stamp(row)) > stampInstant(latest)) latest = stamp(row);
    if (rows.length > 0) wrote = true;
    kept[key] = rows;
  }
  // The higher lamport rides along, so the re-merge's max + 1 is over BOTH copies.
  const lamport = Math.max(loser.meta.lamport, winner.meta.lamport);
  return wrote
    ? ({ ...winner, ...kept, meta: { ...winner.meta, updatedAt: latest, lamport } } as RoadmapFile)
    : null;
}

/** Erase time `b` is later than `a`, the merge's and the erase identity's one order (US-11 AC6): none is earliest, then
 *  instants (no time is -Infinity), a tie takes the larger string. `laterErase`: the later as a meta fragment, or none. */
export function eraseTimeLater(b: string | undefined, a: string | undefined): boolean {
  const [ta, tb] = [a, b].map((s) => (Number.isNaN(stampInstant(s)) ? -Infinity : stampInstant(s)));
  return b !== undefined && (a === undefined || tb > ta || (tb === ta && b > a));
}
function laterErase(a: string | undefined, b: string | undefined): { erasedAt?: string } {
  return eraseTimeLater(b, a) ? { erasedAt: b! } : a === undefined ? {} : { erasedAt: a };
}

/**
 * Merge `remote` (just read from the cloud) into `local` (this device's working
 * copy), producing the file to write back. Deterministic and symmetric.
 */
export function mergeFiles(
  localCopy: RoadmapFile,
  remoteCopy: RoadmapFile,
  opts: MergeOptions,
): RoadmapFile {
  // An erased row never comes back, whichever copy holds it and whatever its
  // clocks say: the listed rows go first, from both sides (US-09 AC23).
  const erasedRows = mergeErasedRows(localCopy, remoteCopy);
  const listed = new Set(erasedRows?.ids);
  const local = withoutListed(localCopy, listed);
  const remote = withoutListed(remoteCopy, listed);
  // A listed file, or one holding a core row, is one an older reader must
  // refuse (US-09 AC23, US-66 AC15). Never lower than either side.
  const listing = {
    schemaVersion: Math.max(recordSchemaVersion(local), recordSchemaVersion(remote), recordSchemaVersion({ erasedRows })),
    ...(erasedRows ? { erasedRows } : null),
  };
  // "Delete All My Data" gate: a higher eraseEpoch wins. The union semantics
  // below deliberately never lose data — which is exactly wrong for deletion:
  // without this gate, any other copy would resurrect the erased records on
  // its next sync. The losing side never saw the erase; which of its rows
  // survive is decided below.
  const localEpoch = local.meta.eraseEpoch ?? 0;
  const remoteEpoch = remote.meta.eraseEpoch ?? 0;
  // The file's clock only ever moves forward. Migration clamps mutable row
  // and field updatedAt to the file's last write, so a lagging device must not
  // rewind that anchor. Immutable createdAt/addedAt are never clamped.
  const updatedAt = [opts.now, local.meta.updatedAt, remote.meta.updatedAt].reduce(latestStamp);
  if (localEpoch !== remoteEpoch) {
    const localWins = localEpoch > remoteEpoch;
    const [top, loser] = localWins ? [local, remote] : [remote, local];
    const winner = { ...top, ...listing };
    // Re-merge what the loser may keep — on the winner's file, at the
    // winner's epoch — through the ordinary path below, which for those two
    // inputs is an equal-epoch merge. When every erase the loser missed listed
    // its ids, a row none of them listed is one no erase saw, so all its
    // unlisted rows stay (US-09 AC23). Past an erase that listed nothing, only
    // the rows it created at or after the winner's `erasedAt` (AC20): `>=`
    // keeps a row that shares the erase's millisecond, and a stamp that does
    // not parse is dropped.
    const list = top.erasedRows;
    const erasedAt = winner.meta.erasedAt;
    const admit = list && Math.min(localEpoch, remoteEpoch) >= list.fromEpoch - 1
      ? () => true
      : erasedAt === undefined
        ? null
        : (key: StampedArray, stamp: string) => CREATED_STAMPS.includes(key) && stampInstant(stamp) >= stampInstant(erasedAt);
    const kept = admit ? rowsSince(loser, winner, admit) : null;
    if (kept) {
      // `now: updatedAt` carries the max over BOTH metas into the re-merge —
      // the pruned copy wears the winner's meta, so the loser's own clock
      // would otherwise be dropped here (the never-rewind guard above). The
      // winner's opt-in stands whole, as when nothing is rescued (US-17 AC19).
      const next = { ...opts, now: updatedAt };
      return { ...(localWins ? mergeFiles(winner, kept, next) : mergeFiles(kept, winner, next)), reminderOptIn: winner.reminderOptIn };
    }
    return {
      ...winner,
      // One row per key here too, as in any merge (US-10 AC15).
      ...mergeKeyed(winner, NO_KEYED),
      meta: {
        ...winner.meta,
        updatedAt,
        lastDeviceId: opts.deviceId,
        lamport: nextLamport(local.meta.lamport, remote.meta.lamport),
        eraseEpoch: Math.max(localEpoch, remoteEpoch),
      },
    };
  }

  const merged = {
    // Spread both first so unknown/future top-level fields are preserved at
    // runtime (H7). Known fields below overwrite these.
    ...remote,
    ...local,

    ...listing,
    meta: {
      createdAt:
        local.meta.createdAt < remote.meta.createdAt ? local.meta.createdAt : remote.meta.createdAt,
      updatedAt,
      lastDeviceId: opts.deviceId,
      lamport: nextLamport(local.meta.lamport, remote.meta.lamport),
      eraseEpoch: localEpoch, // equal on both sides in this branch
      // When one side's list covers this epoch and the other's does not, the
      // listing erase's rows go by id; the time that still decides is the
      // unlisted erase's, or a copy that missed it would lose rows typed
      // between the two (US-09 AC23). A list that claims nothing counts as
      // no list.
      ...(listsThisEpoch(local) === listsThisEpoch(remote)
        ? laterErase(local.meta.erasedAt, remote.meta.erasedAt)
        : laterErase((listsThisEpoch(local) ? remote : local).meta.erasedAt, undefined)),
    },

    profile: mergeFields<RoadmapProfile>(local.profile, remote.profile),
    screenings: mergeFields<FileScreenings>(local.screenings, remote.screenings),
    reminderOptIn: mergeOptIn(local.reminderOptIn, remote.reminderOptIn),

    measurements: mergeSlotted<FileMeasurement>(
      local.measurements,
      remote.measurements,
      (r) => r.metricType,
    ),
    labValues: mergeSlotted<FileLabValue>(local.labValues, remote.labValues, labRowSlot, isFoldRow),

    ...mergeKeyed(local, remote),

    medicationRecords: mergeMedicationRecords(local.medicationRecords, remote.medicationRecords),
    medicationDecisions: unionLog(local.medicationDecisions, remote.medicationDecisions),
    medicationHistory: unionLog<FileMedication>(local.medicationHistory, remote.medicationHistory),
    supplementHistory: unionLog<FileSupplement>(local.supplementHistory, remote.supplementHistory),
    documents: mergeDocuments(local.documents, remote.documents),
    screeningHistory: mergeScreeningHistory<FileScreeningTest>(local.screeningHistory, remote.screeningHistory),
  } as RoadmapFile;
  return { ...merged, schemaVersion: recordSchemaVersion(merged) }; // the merge that first writes opt-in `tokens` lifts it (US-17 AC19)
}

type KeyedLists = Pick<RoadmapFile, 'medications' | 'supplements' | 'reminderPreferences' | 'recommendationSnapshots'>;
const NO_KEYED: KeyedLists = { medications: [], supplements: [], reminderPreferences: [], recommendationSnapshots: [] };

/** The lists that keep one row per key, within a copy as across (US-10 AC15). */
function mergeKeyed(local: KeyedLists, remote: KeyedLists): KeyedLists {
  return {
    medications: mergeByKey<FileMedication>(local.medications, remote.medications, (r) => r.medicationKey),
    supplements: mergeByKey<FileSupplement>(local.supplements, remote.supplements, (r) => r.supplementKey),
    reminderPreferences: mergeByKey<FileReminderPreference>(local.reminderPreferences, remote.reminderPreferences, (r) => r.category),
    recommendationSnapshots: mergeSnapshots(local.recommendationSnapshots, remote.recommendationSnapshots),
  };
}
