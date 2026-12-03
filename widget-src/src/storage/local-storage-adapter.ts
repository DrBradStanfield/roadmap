/**
 * The "no-sync / single-device" tier (implementation plan §5.1) — a real
 * StorageAdapter backed by localStorage. This is what a user gets before they
 * connect a cloud, and it's how the standalone app runs on GitHub Pages with no
 * Brad server and no cloud key. Same SyncManager code path as the cloud
 * adapters, so wiring the app once covers both.
 *
 * Caveat (surfaced to the user elsewhere): localStorage is device-only and can
 * be evicted by the browser. The cloud file is the durable store; this is a cache.
 */
import {
  DOC_KEY_PREFIX, healthWritesAllowed, newLogOffId, noteLogOffHeard, removeByPrefix, safeGetItem, safeRemoveItem, safeSetItem, stopLocalHealthWrites, storageFull,
} from '../lib/storage';
import { ConflictError, ROADMAP_FILE_NAME, StorageError, type ReadResult, type StorageAdapter, type WriteResult } from '@roadmap/health-core/adapter';
import { WritesStoppedError } from '../lib/error-diagnostics';
import { fromAnotherLogOff, LEGACY_DOC_KEY_PREFIX, stamped, unstampText } from '../lib/leftover-stamp';

// The roadmap file keeps its ORIGINAL keys (existing users' device data lives
// under them); other named files (chat-history.json, …) get namespaced keys.
const FILE_KEY = 'health_roadmap_file_v2';
/** Namespaced key prefix for the non-record files (chat-history.json, …), and
 *  their version keys. The record file's own keys never carry the colon, so a
 *  sweep of this prefix leaves health-roadmap.json alone — which is what an
 *  erase needs in local mode, where the file must survive to carry eraseEpoch. */
export const NAMED_FILE_PREFIX = 'health_roadmap_file_v2:';

// Page-lifetime barrier: logout navigates away. Never reopen it in this page;
// an async save may still hold pre-logout health data. It holds every named
// file written through this adapter. Every other cloud-mode tab on this device
// latches too (US-09 AC2c): a content-free key set and removed at once reaches them as `storage` events,
// leaving no residue.
const LOG_OFF_SIGNAL_KEY = 'health_roadmap_log_off_signal';
// The health-write state itself is in lib/storage, shared with the mirror and the drafts.
export function stopRoadmapLocalWrites(): void {
  stopLocalHealthWrites();
  signalLogOff();
}
/** Tell the other tabs. A full localStorage drops the write silently, so
 *  log-off sends it again once the device wipe has freed space (Codex R1). */
export function signalLogOff(): void {
  // Log-off calls this twice, so the id changes twice: the second write is the
  // retry for a full disk, and a sign-in begun between the two is refused by design.
  newLogOffId();
  safeSetItem(LOG_OFF_SIGNAL_KEY, '1');
  safeRemoveItem(LOG_OFF_SIGNAL_KEY);
}
function onLogOffSignal(event: Event): void {
  if ((event as StorageEvent).key === LOG_OFF_SIGNAL_KEY) noteLogOffHeard();
}
/** The page is starting (standalone main(), before its first await) or a
 *  cloud host was just built, and its first read may still be running. The
 *  log-off signal is set and removed at once, so listen now, for the page's
 *  life. The health-write state holds one heard while loading, and a log-off
 *  heard while loading stops the page wherever it opens (US-09 AC2h). The OAuth return
 *  builds two cloud hosts in a row (the lift, then the store), and every way
 *  back to a cloud from a fallback page reloads the page. Re-adding the same
 *  listener is a no-op. */
export function listenForOtherTabsLogOff(): void {
  if (typeof window !== 'undefined') window.addEventListener('storage', onLogOffSignal);
}
export function roadmapLocalWritesStopped(): boolean {
  return !healthWritesAllowed();
}

// Content-free invalidation only: no message ids, text, health values or times.
// Keep it outside the wiped prefixes so a later log-off cannot reset the fence.
const LOCAL_ERASE_GENERATION_KEY = 'health_roadmap_local_erase_generation';
export function localEraseGeneration(): string | null {
  return safeGetItem(LOCAL_ERASE_GENERATION_KEY);
}
export function clearLocalNamedFiles(): void {
  // Shared stores also run without a browser; then there is no device copy.
  if (typeof localStorage === 'undefined') return;
  removeByPrefix(NAMED_FILE_PREFIX);
  try {
    localStorage.setItem(LOCAL_ERASE_GENERATION_KEY, crypto.randomUUID());
  } catch (error) {
    // A missing fence could let an old tab write erased content back. Do not
    // report completed cleanup if invalidation could not be stored.
    throw new StorageError('Could not complete on-device history cleanup.', undefined, error, undefined, fullReason(error), 'refused');
  }
}

function fileKey(fileName: string): string {
  return fileName === ROADMAP_FILE_NAME ? FILE_KEY : NAMED_FILE_PREFIX + fileName;
}
function versionKey(fileName: string): string {
  return `${fileKey(fileName)}_rev`;
}

function readFrom(fileName: string, getItem: (key: string) => string | null): ReadResult {
  const raw = getItem(fileKey(fileName));
  if (raw == null) return { body: null, version: null };
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch (error) {
    throw new StorageError('Local data is corrupt and could not be read.', undefined, error, undefined, undefined, 'no-answer');
  }
  return { body, version: getItem(versionKey(fileName)) ?? '0' };
}

export class LocalStorageAdapter implements StorageAdapter {
  readonly id = 'local' as const;
  readonly label = 'This browser only';

  async connect(): Promise<void> {
    /* nothing to authorise */
  }
  isConnected(): boolean {
    return true;
  }
  async disconnect(): Promise<void> {
    safeRemoveItem(fileKey(ROADMAP_FILE_NAME));
    safeRemoveItem(versionKey(ROADMAP_FILE_NAME));
    // Named record files (chat-history.json, …) and stored documents live under
    // their prefixes — clear both so log-off leaves no health data behind on a
    // shared device. Documents go first: the named-file fence write can throw.
    removeByPrefix(DOC_KEY_PREFIX);
    removeByPrefix(LEGACY_DOC_KEY_PREFIX);
    clearLocalNamedFiles();
  }

  // localStorage is synchronous, so read and write wrap readSync and writeSync.
  // The tab-close save calls those directly, so its write lands before the
  // handler returns (US-10 AC5).
  async read(fileName: string): Promise<ReadResult> {
    return this.readSync(fileName);
  }

  async write(fileName: string, body: object, expectedVersion: string | null): Promise<WriteResult> {
    return this.writeSync(fileName, body, expectedVersion);
  }

  readSync(fileName: string): ReadResult {
    return readFrom(fileName, safeGetItem);
  }

  /** readSync, but a localStorage that throws (a SecurityError) throws here
   *  instead of reading as no record (S69 R2). */
  readSyncStrict(fileName: string): ReadResult {
    return readFrom(fileName, (key) => localStorage.getItem(key));
  }

  writeSync(fileName: string, body: object, expectedVersion: string | null): WriteResult {
    // Check at the synchronous write boundary, including saves whose async
    // read/merge began BEFORE logout. A catch-only guard is too early.
    // Every named file takes the record's write rule (US-09 AC2c): each one
    // written here holds health data (the record, the chat history), so a new
    // file is refused by default. A guest page that opened with no log-off on
    // this device since it loaded always may write.
    if (roadmapLocalWritesStopped()) throw new WritesStoppedError(); // raised refused by its constructor
    // `?? '0'` is defensive: localStorage is externally mutable, so tolerate a
    // present file with a missing version key (treat it as version 0).
    const current = safeGetItem(fileKey(fileName)) == null ? null : safeGetItem(versionKey(fileName)) ?? '0';
    if (expectedVersion !== current) {
      // Best-effort multi-tab guard: catches a tab that wrote in between, on its
      // next save. This is NOT a true cross-tab compare-and-swap (localStorage
      // has none): two tabs can read one version before either hears the
      // other's write. SyncManager re-reads & re-merges.
      throw new ConflictError(`expected version ${expectedVersion}, but local is ${current}`);
    }
    // A count and a random suffix: a record removed (a log-off) and made again
    // must never repeat a revision a tab has already seen (US-34 AC6). Only
    // equality is ever asked of it, so an older bundle's plain count checks too.
    const next = `${(parseInt(current ?? '0', 10) || 0) + 1}-${Math.random().toString(36).slice(2, 10)}`;
    const previous = safeGetItem(fileKey(fileName));
    const written = JSON.stringify(body);
    try {
      localStorage.setItem(fileKey(fileName), written);
    } catch (error) {
      noteRecordSave(fileName, false);
      throw new StorageError(FULL, undefined, error, undefined, fullReason(error), 'refused'); // a setItem that throws stored nothing
    }
    try {
      localStorage.setItem(versionKey(fileName), next);
    } catch (error) {
      // A record left under the old revision would let a stale tab's save
      // pass the check above and replace it, so the old record goes back
      // (US-34 AC6a). It fitted before this save. If another tab wrote in
      // between, or the old record will not fit, the revision goes instead:
      // removing a key cannot hit the quota, and every tab then re-reads.
      const restored = safeGetItem(fileKey(fileName)) === written && restoreItem(fileKey(fileName), previous);
      if (!restored) safeRemoveItem(versionKey(fileName));
      noteRecordSave(fileName, safeGetItem(fileKey(fileName)) === written);
      // Not put back, the record may have stored: never a definite refusal (S69).
      throw restored
        ? new StorageError(FULL, undefined, error, undefined, fullReason(error), 'refused')
        : new StorageError(FULL, 'This change may have been stored. Read the record again before trying it a second time.', error, undefined, fullReason(error), 'may-have-landed');
    }
    noteRecordSave(fileName, true);
    return { version: next };
  }

  /** The file's stored revision, null when there is none: the version
   *  writeSync checks, so an erase can replace bytes no record reads (US-11
   *  AC9). Cheap, so a tab can ask each time it comes back (US-34 AC6). */
  revision(fileName: string): string | null {
    return safeGetItem(fileKey(fileName)) == null ? null : safeGetItem(versionKey(fileName)) ?? '0';
  }

  /** Remove the file at the revision it was read at, as writeSync checks:
   *  another tab's write since stays (US-06 AC13). */
  removeSync(fileName: string, expectedVersion: string | null): void {
    const current = this.revision(fileName);
    if (expectedVersion !== current) throw new ConflictError(`expected version ${expectedVersion}, but local is ${current}`);
    safeRemoveItem(fileKey(fileName));
    safeRemoveItem(versionKey(fileName));
  }

  /** Another tab's save. The browser fires `storage` in every OTHER tab of
   *  this origin when one tab changes a key (US-34 AC6). Only this file's key
   *  counts, and a clear(), which names no key. */
  watch(fileName: string, onChange: () => void, signal: AbortSignal): void {
    const key = fileKey(fileName);
    const heard = (event: StorageEvent) => {
      if (event.key === key || event.key === null) onChange();
    };
    window.addEventListener('storage', heard, { signal });
  }

  async readDocument(ref: string): Promise<Blob> {
    // One stored before stamps, a bare data URL under the old prefix, reads too (US-11 AC16).
    // One stored before a log-off made since is absent, and goes.
    const stored = safeGetItem(DOC_KEY_PREFIX + ref) ?? safeGetItem(LEGACY_DOC_KEY_PREFIX + ref);
    const { stamp, value } = stored == null ? { stamp: null, value: null } : unstampText(stored);
    if (fromAnotherLogOff(stamp)) safeRemoveItem(DOC_KEY_PREFIX + ref);
    const dataUrl = fromAnotherLogOff(stamp) ? null : value;
    if (typeof dataUrl !== 'string') throw new StorageError(`document not found: ${ref}`, undefined, undefined, undefined, undefined, 'refused');
    return (await fetch(dataUrl)).blob(); // data: URLs are fetchable → preserves mime type
  }

  async writeDocument(ref: string, bytes: Blob): Promise<void> {
    const dataUrl = await blobToDataUrl(bytes);
    // The record's write rule (US-09 AC2c): every device document's bytes pass here.
    if (roadmapLocalWritesStopped()) throw new WritesStoppedError(); // raised refused by its constructor
    try {
      // Direct setItem (not safeSetItem) so a quota overflow surfaces instead of
      // silently dropping the document — no silent data loss.
      localStorage.setItem(DOC_KEY_PREFIX + ref, JSON.stringify(stamped(dataUrl)));
    } catch (error) {
      throw new StorageError(
        'Could not store the document in this browser (its storage is likely full). Connect a cloud backend for documents.',
        undefined,
        error,
        undefined,
        fullReason(error),
        'refused',
      );
    }
  }
}

export const FULL = 'Could not save on this device (local storage may be full).';

/** `storage-full` when the browser named a refused write a full store, as a full cloud is named
 *  (US-09 AC69); any other refusal, blocked storage among them, names no reason. */
function fullReason(error: unknown): 'storage-full' | undefined {
  return storageFull(error) ? 'storage-full' : undefined;
}

/** This browser stores a copy of the record (US-09 AC49); unreadable storage stores none. */
export function deviceRecordStored(): boolean {
  return safeGetItem(FILE_KEY) !== null;
}

/** US-01 AC5: the last write of the record on this device was refused and
 *  left none of its change stored. Set and cleared here, at the write, the
 *  one place that knows; the guest's status line listens for the event. */
export const LOCAL_SAVE_EVENT = 'hr:local-save-changed';
let saveRefused = false;
export function localSaveRefused(): boolean {
  return saveRefused;
}
function noteRecordSave(fileName: string, stored: boolean): void {
  if (fileName !== ROADMAP_FILE_NAME || saveRefused === !stored) return;
  saveRefused = !stored;
  try {
    window.dispatchEvent(new Event(LOCAL_SAVE_EVENT));
  } catch {
    /* non-browser environment */
  }
}

/** Put a key back as it was (`null`: absent). False when the write refuses. */
function restoreItem(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
