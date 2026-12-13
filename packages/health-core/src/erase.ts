/**
 * The erased record: what "Delete All My Data" writes (US-11, US-09 AC20 and
 * AC23). Pure arithmetic over the copies the eraser has read; the reading,
 * the write and the cleanup are the caller's. The web widget's RoadmapStore
 * calls it, and so will the iPhone app, so both erase by one rule.
 */
import { mergeErasedRows, rowRootIds, stampInstant } from './merge';
import { migrateFile } from './migrate';
import { mergeOptIn } from './reminder-rows';
import { recordSchemaVersion, REMINDER_PROVIDERS, type FileReminderOptIn, type RoadmapFile } from './roadmap-file';
import type { SyncContext } from './sync-manager';

export interface EraseInputs {
  /** The stored record, read at erase time; null when it could not be read
   *  (only the device tier erases then: there is no other copy to list). */
  stored: RoadmapFile | null;
  /** The eraser's own working copy. */
  own: RoadmapFile;
  /** On a cloud, the device copy where failed saves wait; null when there is
   *  none or it could not be read into a record. */
  device: RoadmapFile | null;
  /** The erase's observed set: every opt-in row it saw, in any copy or merge, from its start (US-11 AC15). */
  observed?: RoadmapFile['reminderOptIn'];
  ctx: SyncContext;
}

export function buildErasedFile({ stored, own, device, observed, ctx }: EraseInputs): RoadmapFile {
  // Bump the erase epoch so the empty file BEATS the merge — persist goes
  // through read-merge-write, whose never-lose-data semantics would otherwise
  // resurrect every record from the stored copy (and any other device's).
  // Bump past the stored epoch as well (US-11 AC7), and past the device
  // copy's: a failed save mirrors the erase there, and must win (AC9).
  const eraseEpoch = Math.max(...[stored, own, device].map((file) => file?.meta.eraseEpoch ?? 0)) + 1;
  // WHICH rows, so the merge drops them on every copy and keeps every row no
  // erase saw (US-09 AC23): the stored record's, this copy's and, on a
  // cloud, this device's file, where other tabs' failed saves wait.
  const copies = [stored, own, device].filter((file): file is RoadmapFile => file !== null);
  // The list keeps the claim the merge of every copy read makes: every erase
  // from `fromEpoch` on listed its ids. The device copy's history counts too,
  // so a legacy erase there that listed nothing keeps its gap (AC9). With no
  // list anywhere, this erase is the first to list.
  const before = [stored, device].reduce<Pick<RoadmapFile, 'meta' | 'erasedRows'>>((acc, file) => file ? {
    meta: { ...acc.meta, eraseEpoch: Math.max(acc.meta.eraseEpoch ?? 0, file.meta.eraseEpoch ?? 0) },
    erasedRows: mergeErasedRows(acc as RoadmapFile, file),
  } : acc, own).erasedRows;
  const ids = new Set(copies.flatMap((file) => [...rowRootIds(file), ...(file.erasedRows?.ids ?? [])]));
  const erasedRows = { fromEpoch: before?.fromEpoch ?? eraseEpoch, ids: [...ids].sort() };
  // An erase must not silently re-consent the user. Under US-17's default-on
  // model the empty file reads as "never decided", so the next app load would
  // enrol them again — undoing an explicit opt-out (AC4), and for an ENROLLED
  // user refilling the server row the pre-erase hook just tore down, with no
  // token left here to cancel it. So anyone who HAD an opt-in, active or
  // cancelled, comes out of the erase with reminders off; the manual toggle
  // still re-enrols, because that is the user asking. A higher eraseEpoch
  // wins the merge, and a losing copy keeps only rows the erase did not list
  // (US-09 AC23), never its opt-in, so the record on their other devices
  // can't save them either. Carry the decision, never the identity: no
  // token, no email address. Every copy read counts: an opt-in another
  // device saved after this copy was read sits only in the stored record or
  // the device file (US-11 AC4). Any of them turns reminders off; the newest
  // stamp only picks which provider the cancelled opt-in names.
  // One rule (US-11 AC15, I2): the marker is written if and only if any
  // decision was seen, in a copy read or in the erase's observed set. It names
  // the newest row's provider only when that is one the app writes; otherwise
  // it names none, and a reader of a cancelled marker never reads one.
  const decided = [own, stored, device].reduce((seen, file) => mergeOptIn(seen, file?.reminderOptIn), observed);
  // WHEN, beside WHICH: read only by a copy that missed an earlier erase
  // that listed nothing (US-09 AC20, AC23). Floored 1 ms past the last
  // write this eraser has seen, so a slow clock here cannot let through a
  // row it already erased. A clock more than a day past now is broken, not
  // slow: it reads as now, so it cannot push the erase out over later rows.
  const now = stampInstant(ctx.now);
  const seen = [stored?.meta.updatedAt, own.meta.updatedAt].map(stampInstant);
  const floor = seen.filter((t) => t <= now + 86_400_000); // NaN fails too
  const erasedAt = new Date(Math.max(now, ...floor) + 1).toISOString();

  const file = migrateFile(null, ctx);
  file.erasedRows = erasedRows;
  // The list's version, not the core rows' (US-66 AC15): an erased file holds none.
  file.schemaVersion = recordSchemaVersion(file);
  file.meta.eraseEpoch = eraseEpoch;
  file.meta.erasedAt = erasedAt;
  const marker = cancelledMarker(decided, ctx.now);
  if (marker) file.reminderOptIn = marker;
  return file;
}

/** The erased record's reminders marker (I2): cancelled, with no token or address, when any decision was
 *  seen; else none. It names the newest row's provider only when that is one the app writes. */
export function cancelledMarker(decided: RoadmapFile['reminderOptIn'], now: string): FileReminderOptIn | undefined {
  if (!decided) return undefined;
  const provider = (REMINDER_PROVIDERS as readonly unknown[]).includes(decided.provider) ? decided.provider : undefined;
  return { status: 'cancelled', token: '', email: '', ...(provider ? { provider } : {}), updatedAt: now, lamport: 1 } as FileReminderOptIn;
}

/** What the chat shows when a reply's record was erased since its question
 *  was asked: none of its edits apply (US-16 AC2a, US-67 AC5). The web reads
 *  it here; the iPhone keeps its own copy (`ChatEdits.moved`) until a later
 *  change moves it to this one. */
export const RECORD_CHANGED_SINCE_ASKED = 'Not saved: your record changed since you asked.';

/** What the web chat shows for a reply that lands while this tab's erase reads
 *  the record, before it swaps the copy (lead A6). It goes when the erase ends:
 *  an erase that lands moves the record, and one that stops short deleted
 *  nothing (ChatEdits drops it, A6 R2). */
export const ERASE_IN_PROGRESS = 'Your data is being deleted. Try again in a moment.';
