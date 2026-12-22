import { fileKey, versionKey, NAMED_FILE_PREFIX, LOG_OFF_SIGNAL_KEY, LOCAL_ERASE_GENERATION_KEY } from '../lib/browser-keys';
import {
  logOffId, logOffIdAtLoad, chosenRecord, DOC_KEY_PREFIX, healthWritesAllowed, newLogOffId, noteLogOffHeard, removeByPrefix, safeGetItem, safeRemoveItem, safeSetItem, stopLocalHealthWrites, storageFull,
} from '../lib/storage';
import { ConflictError, ROADMAP_FILE_NAME, StorageError, type ReadResult, type StorageAdapter, type WriteResult } from '@roadmap/health-core/adapter';
import { WritesStoppedError } from '../lib/error-diagnostics';
import { documentUrl, shownErase } from '../lib/stamped-storage';

export { versionKey, NAMED_FILE_PREFIX, LOG_OFF_SIGNAL_KEY };
export function logOffRefused(): StorageError {
  return new StorageError('Something went wrong — please retry.', undefined, undefined, undefined, undefined, 'refused');
}
export function stopRoadmapLocalWrites(): void {
  if (!safeSetItem(LOG_OFF_SIGNAL_KEY, '1') || safeGetItem(LOG_OFF_SIGNAL_KEY) !== '1') {
    throw logOffRefused();
  }
  stopLocalHealthWrites();
  newLogOffId();
}
/** Retire sign-ins begun during cleanup before releasing the other tabs. */
export function signalLogOff(): boolean {
  if (!newLogOffId() || logOffId() === logOffIdAtLoad) return false;
  try {
    localStorage.removeItem(LOG_OFF_SIGNAL_KEY);
    return localStorage.getItem(LOG_OFF_SIGNAL_KEY) === null;
  } catch { return false; }
}
function onLogOffSignal(event: StorageEvent): void {
  if (event.key === LOG_OFF_SIGNAL_KEY) noteLogOffHeard();
}
export function listenForOtherTabsLogOff(): void {
  if (typeof window !== 'undefined') window.addEventListener('storage', onLogOffSignal);
}
export function roadmapLocalWritesStopped(): boolean {
  return !healthWritesAllowed();
}

// Content-free invalidation only: no message ids, text, health values or times.
// Keep it outside the wiped prefixes so a later log-off cannot reset the fence.
export function localEraseGeneration(): string | null {
  return safeGetItem(LOCAL_ERASE_GENERATION_KEY);
}
export function clearLocalNamedFiles(): void {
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

// This copy is device-only. The browser can evict it.
export class LocalStorageAdapter implements StorageAdapter {
  readonly id = 'local' as const;
  readonly label = 'This browser only';

  async disconnect(): Promise<void> {
    safeRemoveItem(fileKey(ROADMAP_FILE_NAME));
    safeRemoveItem(versionKey(ROADMAP_FILE_NAME));
    // Clear both prefixes so log-off leaves no health data on a shared device.
    // Documents go first because writing the erase fence can throw.
    removeByPrefix(DOC_KEY_PREFIX);
    clearLocalNamedFiles();
  }

  // Sync variants are used directly by tab-close saves so writes land before unload.
  async read(fileName: string): Promise<ReadResult> {
    return this.readSync(fileName);
  }

  async write(fileName: string, body: object, expectedVersion: string | null): Promise<WriteResult> {
    return this.writeSync(fileName, body, expectedVersion);
  }

  readSync(fileName: string): ReadResult {
    return readFrom(fileName, safeGetItem);
  }

  // A SecurityError here must never count as an empty record.
  readSyncStrict(fileName: string): ReadResult {
    return readFrom(fileName, (key) => localStorage.getItem(key));
  }

  writeSync(fileName: string, body: object, expectedVersion: string | null): WriteResult {
    // Every named file can hold health data. Check at the synchronous write boundary
    // to block saves whose read or merge began before log-off.
    if (roadmapLocalWritesStopped()) throw new WritesStoppedError();
    // A file can lose its version key. Treat it as version 0.
    const current = safeGetItem(fileKey(fileName)) == null ? null : safeGetItem(versionKey(fileName)) ?? '0';
    if (expectedVersion !== current) {
      // localStorage has no atomic compare-and-swap. Two tabs can read the same version.
      // SyncManager must re-read and merge on conflict.
      throw new ConflictError(`expected version ${expectedVersion}, but local is ${current}`);
    }
    // A recreated record must never reuse a revision. Compare only for equality, even with plain counts.
    const next = `${(parseInt(current ?? '0', 10) || 0) + 1}-${Math.random().toString(36).slice(2, 10)}`;
    const previous = safeGetItem(fileKey(fileName));
    const written = JSON.stringify(body);
    try {
      localStorage.setItem(fileKey(fileName), written);
    } catch (error) {
      // If setItem throws, nothing was stored.
      noteRecordSave(fileName, false);
      throw new StorageError(FULL, undefined, error, undefined, fullReason(error), 'refused');
    }
    try {
      localStorage.setItem(versionKey(fileName), next);
    } catch (error) {
      // Restore the old body so a stale tab cannot overwrite the new one under the old version.
      // If rollback fails, removing the version cannot hit quota. Tabs must re-read on mismatch.
      const restored = safeGetItem(fileKey(fileName)) === written && restoreItem(fileKey(fileName), previous);
      if (!restored) safeRemoveItem(versionKey(fileName));
      noteRecordSave(fileName, safeGetItem(fileKey(fileName)) === written);
      // Without a restore the new body may remain stored. Never report a definite refusal.
      throw restored
        ? new StorageError(FULL, undefined, error, undefined, fullReason(error), 'refused')
        : new StorageError(FULL, 'This change may have been stored. Read the record again before trying it a second time.', error, undefined, fullReason(error), 'may-have-landed');
    }
    noteRecordSave(fileName, true);
    return { version: next };
  }

  // Match writeSync even for unreadable JSON so an erase can replace it.
  revision(fileName: string): string | null {
    return safeGetItem(fileKey(fileName)) == null ? null : safeGetItem(versionKey(fileName)) ?? '0';
  }

  // Pass the revision read with the file so a later save by another tab is detected.
  removeSync(fileName: string, expectedVersion: string | null): void {
    const current = this.revision(fileName);
    if (expectedVersion !== current) throw new ConflictError(`expected version ${expectedVersion}, but local is ${current}`);
    safeRemoveItem(fileKey(fileName));
    safeRemoveItem(versionKey(fileName));
  }

  // The writing tab gets no storage event. A clear names no key.
  watch(fileName: string, onChange: () => void, signal: AbortSignal): void {
    const key = fileKey(fileName);
    const heard = (event: StorageEvent) => {
      if (event.key === key || event.key === null) onChange();
    };
    window.addEventListener('storage', heard, { signal });
  }

  async readDocument(ref: string): Promise<Blob> {
    const dataUrl = documentUrl(safeGetItem(DOC_KEY_PREFIX + ref));
    if (dataUrl == null) throw new StorageError(`document not found: ${ref}`, undefined, undefined, undefined, undefined, 'refused');
    // Fetching the data URL preserves its MIME type.
    return (await fetch(dataUrl)).blob();
  }

  async writeDocument(ref: string, bytes: Blob): Promise<void> {
    // Keep the erase generation the upload began under, even if it changes during conversion.
    const erase = shownErase();
    const dataUrl = await blobToDataUrl(bytes);
    if (roadmapLocalWritesStopped()) throw new WritesStoppedError();
    try {
      // Direct setItem (not safeSetItem) so quota overflow throws instead of silently dropping the document.
      localStorage.setItem(DOC_KEY_PREFIX + ref, JSON.stringify({ erase, record: chosenRecord(), value: dataUrl }));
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

function fullReason(error: unknown): 'storage-full' | undefined {
  return storageFull(error) ? 'storage-full' : undefined;
}

// Unreadable storage also counts as no copy.
export function deviceRecordStored(): boolean {
  return safeGetItem(fileKey(ROADMAP_FILE_NAME)) !== null;
}

export const LOCAL_SAVE_EVENT = 'hr:local-save-changed';
// Only record saves count. An unreadable write can still have landed.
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
  }
}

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
