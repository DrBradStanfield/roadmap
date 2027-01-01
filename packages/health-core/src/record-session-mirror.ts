import { ROADMAP_FILE_NAME, StorageError, type StorageAdapter } from './adapter';
import { eraseIdentityOf } from './erase-identity';
import { mergeFiles } from './merge';
import type { DeviceMirror, RecordHost, SyncStorage } from './record-host';
import type { RecordSession } from './record-session';
import { contentOf } from './record-session-content';
import { recordSync, ROADMAP_DOC } from './roadmap-doc';
import type { RoadmapFile } from './roadmap-file';
import type { SaveResult, SyncContext } from './sync-manager';

export function deviceCopyRevision(host: RecordHost): string | null | undefined {
  return host.tier === 'cloud' ? host.mirror.sync?.revision(ROADMAP_FILE_NAME) : undefined;
}

export const landedOf = (file: RoadmapFile) => ({ identity: eraseIdentityOf(file), epoch: file.meta.eraseEpoch ?? 0, optIn: file.reminderOptIn });

// A retry may have stored the erase before it failed. Check the copy itself.
// Without a synchronous path, the iPhone puts the erase back.
export function deviceCopyHoldsErase(s: RecordSession): boolean {
  const sync = s.host.tier === 'cloud' ? s.host.mirror.sync : undefined;
  if (!sync) return false;
  let body: unknown;
  try {
    ({ body } = (sync.readSyncStrict ?? sync.readSync).call(sync, ROADMAP_FILE_NAME));
  } catch (error) {
    // An unreadable store errs toward cancellation. A parse failure means put the erase back.
    return !(error instanceof StorageError && error.cause instanceof SyntaxError);
  }
  if (body == null) return false;
  try {
    const landed = landedOf(ROADMAP_DOC.migrate(body, s.ctx()));
    if (landed.epoch < (s.current.meta.eraseEpoch ?? 0)) return false;
    // Teardown must spare the active tokens of the copy that holds the erase.
    s.landedOptIn = landed;
    return true;
  } catch {
    // The mirror migrates before writing, so a failed migration means it never replaced the copy.
    return false;
  }
}

// The cloud save may never land when the page closes. Merge only this page's copy.
// Keep rows only the device holds and drop rows an erase listed.
export function mirrorNowSession(s: RecordSession, mirror: DeviceMirror): void {
  if (!mirror.sync || !s.mirrorOurs(mirror)) return;
  try {
    // The merge moves the clock so no edit is rewound.
    const ctx = s.ctx();
    const { body, version } = mirror.sync.readSync(ROADMAP_FILE_NAME);
    const merged = ROADMAP_DOC.merge(s.current, ROADMAP_DOC.migrate(body, ctx), ctx);
    mirror.pending.set();
    s.deviceCopySeen = mirror.sync.writeSync(ROADMAP_FILE_NAME, merged, version).version;
  } catch (error) {
    reportDeparture(s, error);
  }
}

const departureReported = new WeakSet<RecordSession>();

// Report only the error and closed tags. A failed report must never stop the async save.
function reportDeparture(s: RecordSession, error: unknown): void {
  try {
    s.host.report(error, { op: 'mirror-write', repeat: departureReported.has(s) });
  } catch {
  }
  departureReported.add(s);
}

// Keep the marker if another tab added changes, the copy is unreadable or the provider changed.
// The iPhone marker holds its own generation.
export function releaseMarkerSession(s: RecordSession, mirror: DeviceMirror): void {
  if (mirror.stillChosen?.() === false || (mirror.sync && (!mirror.pending.get() || !s.coveredCopy(mirror.sync)))) return;
  // Keep the device copy for an offline start.
  mirror.pending.clear();
}

// Remove only the covered revision this page last read or wrote. localStorage has no cross-tab compare-and-swap.
// On load, keep a copy written since the erase for an offline start.
export function releaseErasedCopySession(s: RecordSession, mirror: DeviceMirror, loaded = false): void {
  const sync = mirror.sync;
  if (!sync?.removeSync || !mirror.stillChosen?.()) return;
  const copy = s.coveredCopy(sync, loaded);
  if (!copy || copy.version !== s.deviceCopySeen) return;
  try {
    sync.removeSync(ROADMAP_FILE_NAME, copy.version);
  } catch {
    return;
  }
  mirror.pending.clear();
}

/** `copy` already holds everything in `other`. Compared with a merge of itself, which alone reorders rows. */
export function copyHolds(copy: RoadmapFile, other: RoadmapFile, ctx: SyncContext): boolean {
  return contentOf(mergeFiles(copy, other, ctx)) === contentOf(mergeFiles(copy, copy, ctx));
}

// A missing copy counts as empty. Null means the copy holds more, is unreadable,
// or shares the working copy's erase when preErase is set.
export function coveredCopySession(s: RecordSession, sync: SyncStorage, preErase = false): { version: string | null } | null {
  try {
    const { body, version } = sync.readSync(ROADMAP_FILE_NAME);
    const ctx = s.ctx();
    const copy = ROADMAP_DOC.migrate(body, ctx);
    if (preErase && eraseIdentityOf(copy) === s.eraseIdentity) return null;
    return contentOf(mergeFiles(s.current, copy, ctx)) === contentOf(s.current) ? { version } : null;
  } catch {
    return null;
  }
}

// Merge before writing across stores. Erase teardown needs the record that landed.
export async function saveRecordInto(target: StorageAdapter, body: unknown, ctx: SyncContext, observe?: (read: RoadmapFile, local: RoadmapFile) => void): Promise<SaveResult<RoadmapFile>> {
  return recordSync(target, ctx.deviceId, ctx.now).save(ROADMAP_DOC.migrate(body, ctx), undefined, { observe });
}
