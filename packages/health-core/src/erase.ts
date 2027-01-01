import { mergeErasedRows, rowRootIds, stampInstant } from './merge';
import { migrateFile } from './migrate';
import { mergeOptIn } from './reminder-rows';
import { recordSchemaVersion, REMINDER_PROVIDERS, type FileReminderOptIn, type RoadmapFile } from './roadmap-file';
import type { SyncContext } from './sync-manager';

export interface EraseInputs {
  /** Only the device tier may erase with an unreadable stored record. It has no other copy to list. */
  stored: RoadmapFile | null;
  own: RoadmapFile;
  /** On cloud storage, other tabs' failed saves wait here. Null when absent or unreadable. */
  device: RoadmapFile | null;
  /** Merged decision from every opt-in row seen in any copy or merge since the erase started. */
  observed?: RoadmapFile['reminderOptIn'];
  ctx: SyncContext;
}

// The caller must read the copies, write the erased file and handle cleanup.
export function buildErasedFile({ stored, own, device, observed, ctx }: EraseInputs): RoadmapFile {
  // Bump past stored, own and device epochs so the empty file beats read-merge-write
  // and does not resurrect rows from any copy or failed save.
  const eraseEpoch = Math.max(...[stored, own, device].map((file) => file?.meta.eraseEpoch ?? 0)) + 1;
  const copies = [stored, own, device].filter((file): file is RoadmapFile => file !== null);
  // Starting at fromEpoch, every erase listed its ids. Preserve any gap from
  // a legacy erase, even on the device copy.
  const before = [stored, device].reduce<Pick<RoadmapFile, 'meta'> & { erasedRows?: RoadmapFile['erasedRows'] | undefined }>((acc, file) => file ? {
    meta: { ...acc.meta, eraseEpoch: Math.max(acc.meta.eraseEpoch ?? 0, file.meta.eraseEpoch ?? 0) },
    erasedRows: mergeErasedRows(acc as RoadmapFile, file),
  } : acc, own).erasedRows;
  // List every seen row so the merge drops it on every copy and keeps rows no erase saw.
  const ids = new Set(copies.flatMap((file) => [...rowRootIds(file), ...(file.erasedRows?.ids ?? [])]));
  const erasedRows = { fromEpoch: before?.fromEpoch ?? eraseEpoch, ids: [...ids].sort() };
  // An empty file would silently re-enrol users, even after an explicit opt-out.
  // Write a cancelled marker if and only if any copy or merge showed a decision.
  const decided = [own, stored, device].reduce((seen, file) => mergeOptIn(seen, file?.reminderOptIn), observed);
  // Stay 1 ms past stored and own writes so a slow clock cannot resurrect erased rows.
  // Ignore timestamps over 1 day ahead of now so a broken clock cannot erase later rows.
  const now = stampInstant(ctx.now);
  const seen = [stored?.meta.updatedAt, own.meta.updatedAt].map(stampInstant);
  const floor = seen.filter((t) => t <= now + 86_400_000);
  // Only a copy that missed an earlier erase with no ids needs this timestamp.
  const erasedAt = new Date(Math.max(now, ...floor) + 1).toISOString();

  const file = migrateFile(null, ctx);
  file.erasedRows = erasedRows;
  // Use the list's schema version. An erased file holds no core rows.
  file.schemaVersion = recordSchemaVersion(file);
  file.meta.eraseEpoch = eraseEpoch;
  file.meta.erasedAt = erasedAt;
  const marker = cancelledMarker(decided, ctx.now);
  if (marker) file.reminderOptIn = marker;
  return file;
}

// Carry the decision, never the token or email. Only name a supported provider
// from the newest row. Readers must ignore the provider on a cancelled marker.
export function cancelledMarker(decided: RoadmapFile['reminderOptIn'], now: string): FileReminderOptIn | undefined {
  if (!decided) return undefined;
  const provider = (REMINDER_PROVIDERS as readonly unknown[]).includes(decided.provider) ? decided.provider : undefined;
  return { status: 'cancelled', token: '', email: '', ...(provider ? { provider } : {}), updatedAt: now, lamport: 1 } as FileReminderOptIn;
}

// If the record was erased since the question, none of the reply's edits apply.
export const RECORD_CHANGED_SINCE_ASKED = 'Not saved: your record changed since you asked.';

// Clear this when the erase ends. An erase that stops short deleted nothing.
export const ERASE_IN_PROGRESS = 'Your data is being deleted. Try again in a moment.';
