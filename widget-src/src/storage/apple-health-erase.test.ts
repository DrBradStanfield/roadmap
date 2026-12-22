/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest';
import { eraseAppleHealth } from '@roadmap/health-core/apple-health-erase';
import { appleHealthSpec, emptied, turnOn } from '@roadmap/health-core/apple-health-file';
import { GoogleDriveAdapter } from './drive';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { RecordSession, eraseIdentityOf } from '@roadmap/health-core/record-session';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { webRecordHost } from './web-record-host';
import { LocalStorageAdapter } from './local-storage-adapter';

const name = appleHealthSpec.fileName;

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

it('US-81 AC6 empties both Drive copies including a cached id missing from search', async () => {
  const record = '[1,null]';
  const old = turnOn(emptied('[0,null]'), 'A', '[0,null]');
  const files = new Map([['a', old], ['b', old]]);
  localStorage.setItem('health_roadmap_gdrive', JSON.stringify({ fileIds: { [name]: 'b' } }));
  localStorage.setItem('health_roadmap_gdrive_tokens', JSON.stringify({ accessToken: 'synthetic', expiresAt: Date.now() + 3600000 }));
  const store = new GoogleDriveAdapter({ clientId: 'synthetic', scope: 's', redirectUri: 'https://example.test/', exchangeUrl: 'https://example.test/exchange' });
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.searchParams.get('q')?.includes(name)) return Response.json({ files: [{ id: 'a' }] });
    const id = url.pathname.split('/').pop()!;
    if (!files.has(id)) throw new Error('unexpected file');
    if (init?.method === 'PATCH') files.set(id, JSON.parse(String(init.body)));
    if (url.searchParams.has('alt')) return Response.json(files.get(id));
    return Response.json({ id, name, trashed: false, version: '1' });
  });
  expect(await eraseAppleHealth(store, record)).toBe('erased');
  expect([...files.values()]).toEqual([emptied(record), emptied(record)]);
});

function cloud() {
  const store = new MemoryAdapter();
  const host = webRecordHost(store);
  if (host.tier !== 'cloud') throw new Error('Expected cloud');
  host.ownsOffFileData = () => true;
  return { store, host };
}

it('US-81 AC6 warns after a failed Apple Health write and finishes on the next erase with the landed identity', async () => {
  const { store, host } = cloud();
  const old = turnOn(emptied('[0,null]'), 'A', '[0,null]');
  await store.write(name, old, null);
  const session = await RecordSession.open(host);
  const other = new MemoryAdapter(store.cloud);
  const identities: string[] = [];
  vi.spyOn(store, 'write').mockImplementation((key, body, version) => {
    if (key === name) {
      identities.push(eraseIdentityOf(JSON.parse(store.cloud.files.get(ROADMAP_FILE_NAME)!.json)));
      if (identities.length === 1) throw new Error('offline');
    }
    return other.write(key, body, version);
  });
  expect(await session.deleteAllData()).toMatchObject({
    success: true, warning: 'Any Apple Health data saved in your cloud folder could not be deleted just now. Delete all your data again to finish.',
  });
  expect((await store.read(name)).body).toEqual(old);
  const first = session.eraseIdentity;
  expect(await session.deleteAllData()).toEqual({ success: true, chatErased: true });
  expect(identities).toEqual([first, session.eraseIdentity]);
  expect(session.eraseIdentity).not.toBe(first);
  expect((await store.read(name)).body).toEqual(emptied(identities[1]));
});

it('US-81 AC6 appends the unread warning to an existing cleanup warning', async () => {
  const { store, host } = cloud();
  await store.write(name, { schemaVersion: 2 }, null);
  host.mirror.wipe = async () => { throw new Error('Cleanup failed.'); };
  const session = await RecordSession.open(host);
  expect(await session.deleteAllData()).toMatchObject({
    success: true, warning: 'Cleanup failed. Any Apple Health data in your cloud folder could not be read, so it is still there, in apple-health.json. You can delete that file yourself.',
  });
});

it.each(['unset', 'refused', 'failed', 'device'])('US-81 AC6 makes no Apple Health request for %s', async kind => {
  const { store, host } = cloud();
  const device = new LocalStorageAdapter();
  if (kind === 'unset') delete host.canEraseAppleHealth;
  if (kind === 'refused') host.ownsOffFileData = () => false;
  const read = vi.spyOn(store, 'read');
  const localRead = vi.spyOn(device, 'read');
  const session = await RecordSession.open(kind === 'device' ? webRecordHost(device) : host);
  if (kind === 'failed') vi.spyOn(store, 'write').mockRejectedValue(new Error('offline'));
  expect((await session.deleteAllData()).success).toBe(kind === 'unset' || kind === 'device');
  expect([...read.mock.calls, ...localRead.mock.calls].map(([key]) => key)).not.toContain(name);
});

it('US-81 AC6 keeps the identity that landed even if another save replaces it during cleanup', async () => {
  const { store, host } = cloud();
  await store.write(name, emptied('[0,null]'), null);
  const session = await RecordSession.open(host);
  host.mirror.wipe = async () => {
    session.landedOptIn = { identity: '[3,null]', epoch: 3, optIn: undefined };
  };
  expect((await session.deleteAllData()).success).toBe(true);
  expect((await store.read(name)).body).toEqual(emptied(session.eraseIdentity));
});

it('US-11 AC4c the server step runs before the Apple Health file is read', async () => {
  const { store, host } = cloud();
  const session = await RecordSession.open(host);
  const steps: string[] = [];
  const read = store.read.bind(store);
  vi.spyOn(store, 'read').mockImplementation((key) => {
    if (key === name) steps.push('apple health');
    return read(key);
  });
  await session.deleteAllData({ afterErase: async () => { steps.push('server step'); } });
  expect(steps).toEqual(['server step', 'apple health']);
});
