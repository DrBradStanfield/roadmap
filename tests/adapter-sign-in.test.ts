/** @vitest-environment jsdom */
// US-09 AC74 (lead A1-5): the sign-in lifecycle (connect, isConnected,
// disconnect) belongs to the browser adapters that keep their own sign-in, not
// to the shared StorageAdapter. An engine adapter is handed its token or its
// path, so it has no lifecycle to carry; the device copy keeps only its wipe.
import { describe, expect, it } from 'vitest';
import { DriveAdapter } from '../packages/health-core/src/drive-rest';
import { DropboxAdapter } from '../packages/health-core/src/dropbox-rest';
import { FileAdapter } from '../packages/health-core/src/file-adapter';
import { MemoryAdapter } from '../packages/health-core/src/memory-adapter';
import { PhoneCloudAdapter, PhoneFileAdapter } from '../ios/engine/cloud-adapters';
import { GoogleDriveAdapter } from '../widget-src/src/storage/drive';
import { DropboxAdapter as BrowserDropboxAdapter } from '../widget-src/src/storage/dropbox';
import { GitHubAdapter } from '../widget-src/src/storage/github';
import { WebDavAdapter } from '../widget-src/src/storage/webdav';
import { LocalStorageAdapter } from '../widget-src/src/storage/local-storage-adapter';

const LIFECYCLE = ['connect', 'isConnected', 'disconnect'] as const;
type Prototype = Record<string, unknown>;
const proto = (adapter: { prototype: unknown }): Prototype => adapter.prototype as Prototype;

describe('the sign-in lifecycle lives only where a sign-in is kept (US-09 AC74)', () => {
  it.each([
    ['Google Drive', GoogleDriveAdapter],
    ['Dropbox', BrowserDropboxAdapter],
    ['GitHub', GitHubAdapter],
    ['WebDAV', WebDavAdapter],
  ])('the browser %s adapter keeps connect, isConnected and disconnect', (_name, adapter) => {
    for (const member of LIFECYCLE) expect(typeof proto(adapter)[member]).toBe('function');
  });

  it.each([
    ['Drive REST', DriveAdapter],
    ['Dropbox REST', DropboxAdapter],
    ['file', FileAdapter],
    ['memory', MemoryAdapter],
    ['iPhone cloud', PhoneCloudAdapter],
    ['iPhone file', PhoneFileAdapter],
  ])('the engine %s adapter carries none of them', (_name, adapter) => {
    for (const member of LIFECYCLE) expect(member in proto(adapter)).toBe(false);
  });

  it('the device copy keeps its wipe and has no connect', () => {
    expect(typeof proto(LocalStorageAdapter).disconnect).toBe('function');
    expect('connect' in proto(LocalStorageAdapter)).toBe(false);
  });
});
