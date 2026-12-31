/**
 * All writers must migrate and merge the record identically.
 */
import { isActive } from './blood-tests';
import { mergeFiles, rootIdOf, rowRootIds } from './merge';
import { fieldsBehind } from './merge-fields';
import { isObject, migrateFile, RecordShapeError } from './migrate';
import { contentOf } from './record-session-content';
import { optInBehind } from './reminder-rows';
import { APPEND_ONLY_ARRAYS, ROW_ARRAYS, type RoadmapFile } from './roadmap-file';
import { ROADMAP_FILE_NAME, type StorageAdapter } from './adapter';
import { SyncManager, type DocumentSpec, type SyncContext } from './sync-manager';

// Check every read, including the re-read before a write. Only an absent file starts fresh.
function assertRecordShape(raw: unknown): void {
  if (raw == null) return;
  if (!isObject(raw) || !('schemaVersion' in raw)) {
    throw new RecordShapeError('it holds something else entirely');
  }
  // Missing or null lists hold no rows. Other non-arrays can blank the record on write.
  for (const key of ROW_ARRAYS) {
    if (raw[key] != null && !Array.isArray(raw[key])) {
      throw new RecordShapeError(`its ${key} is not a list`);
    }
  }
}

function migrateRecord(raw: unknown, ctx: SyncContext): RoadmapFile {
  assertRecordShape(raw);
  return migrateFile(raw as RoadmapFile | null, ctx);
}

export const ROADMAP_DOC: DocumentSpec<RoadmapFile> = {
  fileName: ROADMAP_FILE_NAME,
  migrate: migrateRecord,
  merge: (local, base, ctx) => mergeFiles(local, base, ctx),
  // Clean `given` with the written file's clocks so timestamp adjustments match. Merge the file first to
  // preserve unknown fields. Merge it again to ignore ordering differences across erase epochs.
  holds: (parsed, given, written, ctx) => {
    const { createdAt, updatedAt } = written.meta;
    const ours = migrateRecord({ ...given, meta: { ...given.meta, createdAt, updatedAt } }, ctx);
    return contentOf(mergeFiles(mergeFiles(parsed, ours, ctx), parsed, ctx)) === contentOf(mergeFiles(parsed, parsed, ctx));
  },
  // Check only ids of append-only rows. recommendationSnapshots are regenerated.
  rowIds: (file) => APPEND_ONLY_ARRAYS.flatMap((key) => file[key].map((row) => row.id)),
  lostWrite: (expected, parsed, ctx) => {
    const ours = migrateRecord(expected, ctx);
    const [epoch, stored] = [ours.meta.eraseEpoch ?? 0, parsed.meta.eraseEpoch ?? 0];
    if (stored < epoch) return 'the erase this save wrote';
    const listed = new Set(ours.erasedRows?.ids);
    // Check root ids: an older app's 'X#mv-A' erases X's whole family.
    const roots = new Set([...listed].map(rootIdOf));
    if (rowRootIds(parsed).some((id) => roots.has(rootIdOf(id)))) return 'a row this save erased';
    // Erased lists only grow. If an id goes missing, a stale copy could bring that row back.
    const kept = new Set(parsed.erasedRows?.ids);
    if ([...listed].some((id) => !kept.has(id))) return 'the erased list this save wrote';
    for (const key of ['measurements', 'labValues', 'screeningHistory'] as const) {
      const inactive = new Set(ours[key].filter(row => row.status === 'entered-in-error').map(row => row.id));
      if (parsed[key].some(row => inactive.has(row.id) && isActive(row))) return 'a status change this save wrote';
    }
    if (optInBehind(ours.reminderOptIn, parsed.reminderOptIn)) return 'the reminders opt-in this save wrote';
    const behind = fieldsBehind(ours.profile, parsed.profile).length + fieldsBehind(ours.screenings, parsed.screenings).length;
    return behind > 0 ? `${behind} profile or screening field(s) this save wrote` : null;
  },
};

// A one-shot writer can pass a fixed instant. A long-lived session needs a clock for each write.
export function recordSync(adapter: StorageAdapter, deviceId: string, now: string | (() => string)): SyncManager<RoadmapFile> {
  return new SyncManager<RoadmapFile>(adapter, deviceId, ROADMAP_DOC, { now: typeof now === 'string' ? () => now : now });
}

