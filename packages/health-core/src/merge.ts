// A second writer can overwrite current state. Never trust `correctsId` links.
// A quarantined row can take the base id a chain points at.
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
import { dayValueRank, incomingMeasurements, mergeMedicationRecords, mergeDocuments, mergeScreeningHistory, mergeSlotted, mergeSnapshots, unionLog } from './merge-rows';
import { mergeFields } from './merge-fields';
export { cmpStr, dayOf, daysBetween, laterStamp, latestDayOnEarth, latestStamp, localDay, stampInstant } from './record-time';

// A merge must never write past this ceiling. Migration clamps the re-read,
// so every save would fail verification.
export const MAX_COUNTER = 1e12;

function nextLamport(local: number, remote: number): number {
  return Math.min(Math.max(local, remote) + 1, MAX_COUNTER);
}

export interface MergeOptions {
  deviceId: string;
  // ISO 8601 wall-clock time.
  now: string;
}

// An erase must take quarantined copies, unit conversions, core folds and moved copies with it.
export function rootIdOf(id: string): string {
  return id.replace(/(?:#dup-[0-9a-f]{8}|#si|#core|#mv-[0-9a-f]{8})+$/, '');
}

// Reminder preferences and recommendation snapshots carry no id an erase can list.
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
} as const satisfies Record<RowArray, (r: never) => string>;

type StampedArray = keyof typeof ROW_STAMPS;

// A stale copy can bump updatedAt on a row that predates the erase.
// Two phones can give one provider version the same id at different import times.
const CREATED_STAMPS: readonly StampedArray[] = ['measurements', 'labValues', 'documents', 'screeningHistory', 'medicationDecisions'];

function rootBeforeMoveOf(id: string): string {
  return id.replace(/(?:#dup-[0-9a-f]{8}|#si|#core)+$/, '');
}

// List a moved row under its own id too so older apps drop it.
export function rowRootIds(file: RoadmapFile): string[] {
  return (Object.keys(ROW_STAMPS) as StampedArray[]).flatMap((key) =>
    (file[key] as Array<{ id: unknown }>).flatMap((row) => (typeof row.id === 'string'
      ? [...new Set([rootIdOf(row.id), rootBeforeMoveOf(row.id)])]
      : [])));
}

// An older app may list only X#mv-A. Erasing its root must also take X#mv-B.
export function withoutListed(file: RoadmapFile, listed: ReadonlySet<string>): RoadmapFile {
  if (listed.size === 0) return file;
  const roots = new Set([...listed].map(rootIdOf));
  const out: Record<string, unknown> = { ...file };
  for (const key of Object.keys(ROW_STAMPS) as StampedArray[]) {
    out[key] = (file[key] as Array<{ id: unknown }>).filter((row) => typeof row.id !== 'string' || !roots.has(rootIdOf(row.id)));
  }
  return out as unknown as RoadmapFile;
}

// At equal epochs a missing list may mean a separate erase that listed nothing.
// `fromEpoch` of `eraseEpoch + 1` claims nothing, even when ids remain.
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

// A stale clock could resurrect erased data. Only admitted rows may cross epochs.
// Profile and screening edits on the losing copy are lost.
function rowsSince(
  loser: RoadmapFile,
  winner: RoadmapFile,
  admit: (key: StampedArray, stamp: string) => boolean,
): RoadmapFile | null {
  const kept: Record<string, unknown[]> = {};
  let wrote = false;
  // Carry rescued clocks forward so migration cannot rewind mutable updatedAt stamps.
  let latest = winner.meta.updatedAt;
  for (const key of Object.keys(ROW_STAMPS) as StampedArray[]) {
    const stamp = ROW_STAMPS[key] as (row: unknown) => string;
    const rows = (loser[key] as Array<{ id: unknown }>).filter((row) => typeof row.id === 'string' && admit(key, stamp(row)));
    for (const row of rows) if (stampInstant(stamp(row)) > stampInstant(latest)) latest = stamp(row);
    if (rows.length > 0) wrote = true;
    kept[key] = rows;
  }
  // The next lamport must advance past both copies up to the ceiling.
  const lamport = Math.max(loser.meta.lamport, winner.meta.lamport);
  return wrote
    ? ({ ...winner, ...kept, meta: { ...winner.meta, updatedAt: latest, lamport } } as RoadmapFile)
    : null;
}

// Merge and erase identity must use the same order for erase times.
export function eraseTimeLater(b: string | undefined, a: string | undefined): boolean {
  const [ta, tb] = [a, b].map((s) => (Number.isNaN(stampInstant(s)) ? -Infinity : stampInstant(s)));
  return b !== undefined && (a === undefined || tb > ta || (tb === ta && b > a));
}
function laterErase(a: string | undefined, b: string | undefined): { erasedAt?: string } {
  return eraseTimeLater(b, a) ? { erasedAt: b! } : a === undefined ? {} : { erasedAt: a };
}

export function mergeFiles(
  localCopy: RoadmapFile,
  remoteCopy: RoadmapFile,
  opts: MergeOptions,
): RoadmapFile {
  // An erased row must never come back. Drop listed rows from both sides before merging.
  const erasedRows = mergeErasedRows(localCopy, remoteCopy);
  const listed = new Set(erasedRows?.ids);
  const local = withoutListed(localCopy, listed);
  const remote = withoutListed(remoteCopy, listed);
  // Older readers must refuse a file with an erase list or a core row. Never lower the version.
  const listing = {
    schemaVersion: Math.max(recordSchemaVersion(local), recordSchemaVersion(remote), recordSchemaVersion({ erasedRows })),
    ...(erasedRows ? { erasedRows } : null),
  };
  // Without the epoch check, another copy could resurrect erased records on its next sync.
  const localEpoch = local.meta.eraseEpoch ?? 0;
  const remoteEpoch = remote.meta.eraseEpoch ?? 0;
  // Migration clamps mutable row and field updatedAt to the last write.
  // A lagging device must never rewind that clock.
  const updatedAt = [opts.now, local.meta.updatedAt, remote.meta.updatedAt].reduce(latestStamp);
  if (localEpoch !== remoteEpoch) {
    const localWins = localEpoch > remoteEpoch;
    const [top, loser] = localWins ? [local, remote] : [remote, local];
    const winner = { ...top, ...listing };
    // If every missed erase listed its ids, no erase saw the unlisted rows.
    // Otherwise keep only proven creation times at or after the erase, including the same millisecond.
    const list = top.erasedRows;
    const erasedAt = winner.meta.erasedAt;
    const admit = list && Math.min(localEpoch, remoteEpoch) >= list.fromEpoch - 1
      ? () => true
      : erasedAt === undefined
        ? null
        : (key: StampedArray, stamp: string) => CREATED_STAMPS.includes(key) && stampInstant(stamp) >= stampInstant(erasedAt);
    const kept = admit ? rowsSince(loser, winner, admit) : null;
    if (kept) {
      // The pruned copy carries the winner's meta. Pass updatedAt or lose the other clock.
      const next = { ...opts, now: updatedAt };
      return { ...(localWins ? mergeFiles(winner, kept, next) : mergeFiles(kept, winner, next)), reminderOptIn: winner.reminderOptIn };
    }
    return {
      ...winner,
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
    // Preserve unknown top-level fields from both copies.
    ...remote,
    ...local,

    ...listing,
    meta: {
      createdAt:
        local.meta.createdAt < remote.meta.createdAt ? local.meta.createdAt : remote.meta.createdAt,
      updatedAt,
      lastDeviceId: opts.deviceId,
      lamport: nextLamport(local.meta.lamport, remote.meta.lamport),
      eraseEpoch: localEpoch,
      // Use the unlisted erase's time or a copy that missed it could lose rows entered between erases.
      ...(listsThisEpoch(local) === listsThisEpoch(remote)
        ? laterErase(local.meta.erasedAt, remote.meta.erasedAt)
        : laterErase((listsThisEpoch(local) ? remote : local).meta.erasedAt, undefined)),
    },

    profile: mergeFields<RoadmapProfile>(local.profile, remote.profile),
    screenings: mergeFields<FileScreenings>(local.screenings, remote.screenings),
    reminderOptIn: mergeOptIn(local.reminderOptIn, remote.reminderOptIn),

    measurements: mergeSlotted<FileMeasurement>(
      incomingMeasurements(local.measurements, remote.measurements),
      incomingMeasurements(remote.measurements, local.measurements),
      (r) => r.metricType,
      dayValueRank,
    ),
    labValues: mergeSlotted<FileLabValue>(local.labValues, remote.labValues, labRowSlot, () => (r) => (isFoldRow(r) ? 0 : 1)),

    ...mergeKeyed(local, remote),

    medicationRecords: mergeMedicationRecords(local.medicationRecords, remote.medicationRecords),
    medicationDecisions: unionLog(local.medicationDecisions, remote.medicationDecisions),
    medicationHistory: unionLog<FileMedication>(local.medicationHistory, remote.medicationHistory),
    supplementHistory: unionLog<FileSupplement>(local.supplementHistory, remote.supplementHistory),
    documents: mergeDocuments(local.documents, remote.documents),
    screeningHistory: mergeScreeningHistory<FileScreeningTest>(local.screeningHistory, remote.screeningHistory),
  } as RoadmapFile;
  return { ...merged, schemaVersion: recordSchemaVersion(merged) };
}

type KeyedLists = Pick<RoadmapFile, 'medications' | 'supplements' | 'reminderPreferences' | 'recommendationSnapshots'>;
const NO_KEYED: KeyedLists = { medications: [], supplements: [], reminderPreferences: [], recommendationSnapshots: [] };

function mergeKeyed(local: KeyedLists, remote: KeyedLists): KeyedLists {
  return {
    medications: mergeByKey<FileMedication>(local.medications, remote.medications, (r) => r.medicationKey),
    supplements: mergeByKey<FileSupplement>(local.supplements, remote.supplements, (r) => r.supplementKey),
    reminderPreferences: mergeByKey<FileReminderPreference>(local.reminderPreferences, remote.reminderPreferences, (r) => r.category),
    recommendationSnapshots: mergeSnapshots(local.recommendationSnapshots, remote.recommendationSnapshots),
  };
}
