export { ConflictError, StorageError, ROADMAP_FILE_NAME, type SignInAdapter, type StorageAdapter, type StorageBackendId, type ReadResult, type WriteResult } from '@roadmap/health-core/adapter';
export { SyncManager, type SaveResult } from '@roadmap/health-core/sync-manager';
// RoadmapStore is not re-exported here to avoid a second canonical copy of its names.
export { markSyncPending, isSyncPending, SYNC_PENDING_EVENT, SAVE_STATUS_EVENT } from './roadmap-store';
export { SchemaTooNewError } from '@roadmap/health-core/migrate';
export { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
export { LocalStorageAdapter, signalLogOff } from './local-storage-adapter';
export { DropboxAdapter, type DropboxConfig } from './dropbox';
export { GitHubAdapter, type GitHubConfig } from './github';
export { WebDavAdapter, type WebDavConfig } from './webdav';
export { GoogleDriveAdapter, gisReady, preloadGis } from './drive';
export { DriveGrantRefusedError, DRIVE_FILE_SCOPE, type GoogleDriveConfig } from './drive-config';
export { savePopupGrant } from './drive-popup-grant';
export { getDeviceId } from './device-id';
