/** US-09 AC65: confirm the remembered record before keeping a Drive popup grant. */
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import type { DriveReconnectOutcome } from '@roadmap/health-core/product-events';
import { driveFileIsLive } from '@roadmap/health-core/drive-rest';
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

/** The remembered record file as the transfer's own membership test sees it (discoverRecord): a file by that id,
 *  named as the record and not trashed, is `ok`; trashed, renamed or gone is `missing`; a failed lookup is `failed`. */
export function checkDriveRecord(accessToken: string, fileId: string): Promise<Extract<DriveReconnectOutcome, 'ok' | 'missing' | 'failed'>> {
  return driveFileIsLive(accessToken, fileId, ROADMAP_FILE_NAME).then(live => live ? 'ok' : 'missing', () => 'failed');
}
