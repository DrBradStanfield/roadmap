/** US-09 AC65: confirm the remembered record before keeping a Drive popup grant. */
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import type { DriveReconnectOutcome } from '@roadmap/health-core/product-events';
import { driveFileVersion } from '@roadmap/health-core/drive-rest';
import { contentOf } from '@roadmap/health-core/record-session-content';
import { ROADMAP_DOC } from '@roadmap/health-core/roadmap-doc';
import type { SaveStatus } from '@roadmap/health-core/save-state';
import { BACKEND_KEY, getSignIn, logOffId, safeGetItem } from '../lib/storage';
import { CONFIG_KEY, TOKENS_KEY, type Stored } from './drive-config';
import { LocalStorageAdapter } from './local-storage-adapter';

/** The stored Drive sign-in a reconnect began under: the remembered home, the log-off id, the cached record
 *  file id and the stored grant. `key` compares two readings; `fileId` is the record file to confirm. */
export function driveSignInNow(): { key: string; fileId?: string } {
  const config = getSignIn<Stored>(CONFIG_KEY);
  // The legacy slot fold, as GoogleDriveAdapter's constructor does it (drive.ts); read here without its write.
  const fileId = config?.fileIds?.[ROADMAP_FILE_NAME] ?? config?.fileId;
  return { key: JSON.stringify([safeGetItem(BACKEND_KEY), logOffId(), fileId, safeGetItem(TOKENS_KEY)]), fileId };
}

/** This device's record copy reads back (a strict read: blocked storage or corrupt bytes are false). */
export function deviceCopyReadable(): boolean {
  try {
    new LocalStorageAdapter().readSyncStrict(ROADMAP_FILE_NAME);
    return true;
  } catch {
    return false;
  }
}

export function checkDriveRecord(accessToken: string, fileId: string): Promise<Extract<DriveReconnectOutcome, 'ok' | 'missing' | 'failed'>> {
  return driveFileVersion(accessToken, fileId).then(version => version === null ? 'missing' : 'ok', () => 'failed');
}

/** True when this browser holds a record or an edit that a reconnect with no cached file id could send to an
 *  unconfirmed account: an unsaved edit, a device copy with content, or one that does not read back. */
export function deviceRecordWaiting(status: SaveStatus): boolean {
  if (status !== 'saved') return true;
  try {
    const { body } = new LocalStorageAdapter().readSyncStrict(ROADMAP_FILE_NAME);
    if (body == null) return false;
    // Compared with a fresh record made on the same device at the same time.
    const file = ROADMAP_DOC.migrate(body, { deviceId: 'device', now: new Date().toISOString() });
    return contentOf(file) !== contentOf(ROADMAP_DOC.migrate(null, { deviceId: file.meta.lastDeviceId, now: file.meta.createdAt }));
  } catch {
    return true;
  }
}
