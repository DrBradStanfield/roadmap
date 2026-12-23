// US-82 AC11: the Inbox compares files with a record that is saved and up to date.
import { expect, it } from 'vitest';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import type { RecordHost } from './record-host';
import { RecordSession } from './record-session';
import { createMeasurement } from './roadmap-file';

const NOW = '2026-12-23T00:00:00.000Z';
const row = (id: string) => createMeasurement({ id, metricType: 'weight', value: 80, recordedAt: '2026-12-01', createdAt: NOW });

async function open(cloud: MemoryCloud) {
  const store = new MemoryAdapter(cloud);
  let clock = Date.parse(NOW);
  const session = await RecordSession.open({
    tier: 'cloud', store, clearOffFileData: () => {}, deviceId: () => 'one', clock: { now: () => clock++ },
    timers: { set: () => ({}), clear: () => {} }, remoteChanged: () => {}, failureCause: () => 'other', report: () => {},
    mirror: { adapter: new MemoryAdapter(new MemoryCloud()), pending: { get: () => false, set: () => {}, clear: () => {} },
      writesStopped: () => false, wipe: async () => {}, opened: () => {} },
  } as RecordHost);
  const add = (id: string) => session.edit(file => void file.measurements.push(row(id)), session.eraseIdentity);
  return { store, session, add, ids: () => session.file.measurements.map(m => m.id).sort() };
}

it('US-82 AC11 saves what waits here and takes in what another device saved', async () => {
  const cloud = new MemoryCloud();
  const [a, b] = [await open(cloud), await open(cloud)];
  b.add('theirs');
  await b.session.flush();
  a.add('mine');
  expect(await a.session.refreshSaved()).toBe(true);
  expect(a.ids()).toEqual(['mine', 'theirs']);
  expect(a.session.saveStatus).toBe('saved');
  expect(await a.session.refreshSaved()).toBe(true); // nothing new is still up to date
});

it('US-82 AC11 reads again after an edit made during the read, and gives up after three', async () => {
  const a = await open(new MemoryCloud());
  const read = a.store.read.bind(a.store);
  let edits = 0, limit = 1;
  const reads = () => { if (edits < limit && a.session.saveStatus === 'saved') a.add(`edit-${edits++}`); };
  a.store.read = async (...args) => { const got = await read(...args); reads(); return got; };
  expect(await a.session.refreshSaved()).toBe(true);
  expect(a.ids()).toEqual(['edit-0']);
  limit = 99;
  expect(await a.session.refreshSaved()).toBe(false);
});

it('US-82 AC11 fails when the cloud cannot be reached', async () => {
  const a = await open(new MemoryCloud());
  a.store.read = async () => { throw Error('offline'); };
  await expect(a.session.refreshSaved()).rejects.toThrow();
});
