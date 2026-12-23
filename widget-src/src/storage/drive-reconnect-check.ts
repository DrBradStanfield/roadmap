import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import type { DriveReconnectOutcome } from '@roadmap/health-core/product-events';
import { driveFileIsLive } from '@roadmap/health-core/drive-rest';
import { BACKEND_KEY, getSignIn, logOffId, safeGetItem } from '../lib/storage';
import { CONFIG_KEY, TOKENS_KEY, type Stored } from './drive-config';
import { LocalStorageAdapter } from './local-storage-adapter';

// Compare key with the sign-in at reconnect start. Confirm the remembered
// record by fileId before keeping the popup grant.
export function driveSignInNow(): { key: string; fileId?: string } {
  const config = getSignIn<Stored>(CONFIG_KEY);
  // Matches GoogleDriveAdapter's legacy fileId fallback without writing to storage.
  const fileId = config?.fileIds?.[ROADMAP_FILE_NAME] ?? config?.fileId;
  return { key: JSON.stringify([safeGetItem(BACKEND_KEY), logOffId(), fileId, safeGetItem(TOKENS_KEY)]), fileId };
}

// Blocked storage or corrupt bytes count as unreadable.
export function deviceCopyReadable(): boolean {
  try {
    new LocalStorageAdapter().readSyncStrict(ROADMAP_FILE_NAME);
    return true;
  } catch {
    return false;
  }
}

// Match discoverRecord. A trashed or renamed file counts as missing even if its ID matches.
export function checkDriveRecord(accessToken: string, fileId: string): Promise<Extract<DriveReconnectOutcome, 'ok' | 'missing' | 'failed'>> {
  return driveFileIsLive(accessToken, fileId, ROADMAP_FILE_NAME).then(live => live ? 'ok' : 'missing', () => 'failed');
}
