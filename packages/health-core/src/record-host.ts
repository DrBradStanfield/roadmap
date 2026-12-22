import { httpStatusTag, StorageError, type ReadResult, type StorageAdapter, type WriteResult } from './adapter';
import { eraseIdentityOf } from './erase-identity';
import { mergeFiles } from './merge';
import { ROADMAP_DOC } from './roadmap-doc';
import type { RoadmapFile } from './roadmap-file';
import type { HeldCause } from './erase-held';
import type { SaveStatus } from './save-state';
import type { SaveRetry } from './save-retry-words';
import type { SyncContext } from './sync-manager';

export type RecordFailureOp = 'persist' | 'pre-erase' | 'chat-erase' | 'clear-off-file' | 'after-save' | 'mirror-write';

/** `erase` is the erase identity brought in by a merge, or null for other changes. */
export interface RemoteChange { erase: string | null }

export function laterChange(prior: RemoteChange | null, next: RemoteChange | null): RemoteChange | null {
  return next ? { erase: next.erase ?? prior?.erase ?? null } : prior;
}

export function announce(host: RecordHost, change: RemoteChange | null): void {
  if (change) host.remoteChanged(change);
}

/** `retry`: whether a due retry of a failed save can resolve it. */
export interface SaveTold { status: SaveStatus; retry: boolean; eraseHeld: HeldCause | null }

/** A callback failure must never stop a save. Leave the change untold for the next attempt. */
export function tellSaveStatus(host: RecordHost, told: SaveTold, now: SaveTold): SaveTold {
  if (now.status === told.status && now.retry === told.retry && now.eraseHeld === told.eraseHeld) return told;
  try {
    host.saveStatusChanged?.(now.status, now.retry);
    return now;
  } catch {
    return told;
  }
}

export interface SaveReportKey { cause: string; grant: string }

/** A landed save clears `previous`. Until then the same cause under the same grant repeats. */
export function shouldReport(previous: SaveReportKey | null, now: SaveReportKey): boolean {
  return previous === null || previous.cause !== now.cause || previous.grant !== now.grant;
}

export function reportSaveFailure(host: RecordHost, error: unknown, previous: SaveReportKey | null, grant: string): SaveReportKey {
  const tag = host.tier === 'device' ? host.failureCause(error) : undefined;
  const wrapped = error instanceof Error ? (error as { cause?: unknown }).cause : undefined;
  const typed = error instanceof StorageError ? `${error.reason ?? ''}/${error.outcome}/${httpStatusTag(error)}` : '';
  const key = { cause: `${error instanceof Error ? error.name : ''}/${tag ?? typed}/${wrapped instanceof Error ? wrapped.name : ''}`, grant };
  host.report(error, { op: 'persist', cause: tag, repeat: !shouldReport(previous, key) });
  return key;
}

/** Spare only originals that survive the erase. A stale device copy must not save an erased original.
 * An unreadable copy names nothing. `shown` is null until the page reports its erase. */
export function clearOffFile(host: RecordHost, after: RoadmapFile, ctx: SyncContext, shown: string | null): void {
  let kept = after;
  try {
    const body = host.ownsOffFileData?.() !== false ? host.deviceRecord?.() : null;
    if (body != null) kept = mergeFiles(after, ROADMAP_DOC.migrate(body, ctx), ctx);
  } catch {
  }
  host.clearOffFileData(new Set(kept.documents.filter((d) => !d.deleted && d.fileRef).map((d) => d.fileRef)), eraseIdentityOf(after), shown);
}

export interface SyncStorage {
  readSync(fileName: string): ReadResult;
  /** Unreadable storage must throw. Omit only if `readSync` already throws. */
  readSyncStrict?(fileName: string): ReadResult;
  writeSync(fileName: string, body: object, expectedVersion: string | null): WriteResult;
  /** Null when the file has no stored revision. */
  revision(fileName: string): string | null;
  /** Removes the file only at `expectedVersion` (throws ConflictError otherwise) so concurrent writes survive. */
  removeSync?(fileName: string, expectedVersion: string | null): void;
}

export interface DeviceMirror {
  adapter: StorageAdapter;
  /** A departing page cannot wait for the cloud save. Write unsaved changes here at once. */
  sync?: SyncStorage;
  /** Called after each cloud save read-back, even if more edits follow. */
  verified?(epoch: number): void;
  /** The device copy holds changes still owed to the cloud. */
  pending: { get(): boolean; set(): void; clear(): void };
  /** Revision uploaded at connect. Empty string means no copy, null means no lift recorded. */
  lifted?: { get(): string | null; set(revision: string): void; clear(): void };
  /** True after log-off; no write may recreate the local record. */
  writesStopped(): boolean;
  /** False after a switch stops departure writes. If unknown, omit this method.
   * Then departure still writes, but an incoming erase leaves the device copy alone. */
  stillChosen?(): boolean;
  /** Remove the device copy and related data only after the erase reaches the cloud. */
  wipe(): Promise<void>;
  /** Only after cloud load succeeds, honor cross-tab log-off even if it arrived during load.
   * On failure the fallback device copy may be the only store. */
  opened(): void;
}

interface HostBase {
  store: StorageAdapter;
  /** Only the owner clears entries older than `erase`, sparing `keepOriginals`. Throw if removal is uncertain.
   * Every tab drops screen state when `erase` is later than `shown`. */
  clearOffFileData(keepOriginals: ReadonlySet<string>, erase: string, shown: string | null): void;
  /** Tags legacy off-file entries with the last cleared erase or `erase`. Must not throw. */
  adoptLegacyOffFile?(erase: string): void;
  /** Recheck at each clear and erase. Only the chosen record owns the data, with no log-off since load.
   * Omit when this device always owns it. */
  ownsOffFileData?(): boolean;
  /** Reads the local fallback record synchronously, or null if absent. May throw on unreadable data. */
  deviceRecord?(): unknown;
  /** Subscribes to external store changes and returns an unsubscribe function. Omit to poll instead. */
  watch?(onChange: () => void): () => void;
  /** Device id for the merge’s `lastDeviceId`. */
  deviceId(): string;
  /** Read at each use, never cached. */
  clock: { now(): number };
  /** Engine timers (JavaScriptCore has no built-in timers). Read at each use, never cached. */
  timers: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
  remoteChanged(change: RemoteChange): void;
  saveStatusChanged?(status: SaveStatus, retry: boolean): void;
  /** Once per retry that started a save pass. Send only the trigger and outcome. */
  saveRetried?(retry: SaveRetry): void;
  /** Maps a device-tier write error to a closed-set tag ('other' if unknown). */
  failureCause(error: unknown): string;
  /** Pass the error and closed tags only, never record content.
   * `repeat` means this failure was already reported this session. */
  report(error: unknown, at: { op: RecordFailureOp; cause?: string; repeat: boolean }): void;
}

export type RecordHost =
  | (HostBase & {
      /** The only copy must save before the page goes. An unreadable record must not block erase. */
      tier: 'device';
      sync: SyncStorage;
      /** Advance the fence when clearing sibling files so a stale writer cannot bring them back. */
      clearNamedFiles(): void;
      /** Content-free marker moved by `clearNamedFiles` so chat sessions drop pre-erase data. */
      eraseFence(): string | null;
      /** Check access at each use. Omission means open. */
      deviceFilesOpen?(): boolean;
    })
  | (HostBase & { tier: 'cloud'; mirror: DeviceMirror; sync?: never });

/** Only the chosen cloud may consume the uploaded revision at first open.
 * A later device write still needs merging even if another tab cleared the pending marker. */
export function liftMissed(mirror: DeviceMirror, copyRevision: string | null | undefined): boolean {
  const lifted = mirror.lifted?.get();
  if (lifted == null || !mirror.stillChosen?.()) return false;
  mirror.lifted!.clear();
  if ((copyRevision ?? '') === lifted) return false;
  mirror.pending.set();
  return true;
}

export function contextOf(host: Pick<RecordHost, 'deviceId' | 'clock'>): SyncContext {
  return { deviceId: host.deviceId(), now: new Date(host.clock.now()).toISOString() };
}
