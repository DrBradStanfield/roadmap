// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import { computeRecordPlan } from '@roadmap/health-core/record-plan';
import { recordReminderSchedule } from '@roadmap/health-core/record-reminders';
import { deviceWrites } from '@roadmap/health-core/device-export';
import { MEASUREMENT_SOURCES } from '@roadmap/health-core/validation';
import { mergeFiles } from '@roadmap/health-core/merge';
import { hasSavedRecord } from '../lib/roadmap-data';
import { inboxDevice } from './inbox-device';
import { RoadmapStore } from './roadmap-store';
import { database } from './__fixtures__/inbox-database';
vi.mock('../lib/build-flags', () => ({ SHOPIFY_SURFACE: true, LOCAL_FIRST: true }));
afterEach(() => vi.unstubAllGlobals());

const emptyFile = (eraseEpoch: number) => {
  const file = createEmptyFile({ deviceId: 'test', now: '2026-12-23T00:00:00.000Z' });
  return { ...file, meta: { ...file.meta, eraseEpoch } };
};

it('US-82 AC1, AC8 drops results kept before an erase made on another device, without a plan or the Inbox code', async () => {
  vi.stubGlobal('indexedDB', database());
  const kept = { account:'one', erase:'[0,null]', revision:'r', kind:'listed' as const, entries:[] };
  await inboxDevice.store(kept, null);
  const memory = new MemoryAdapter();
  localStorage.setItem('health_roadmap_backend', memory.id);
  await memory.write('health-roadmap.json', emptyFile(0), null);
  await RoadmapStore.create(memory);
  await new Promise(r => setTimeout(r, 20));
  expect(await inboxDevice.load()).toEqual(kept);
  const { version } = await memory.read('health-roadmap.json');
  await memory.write('health-roadmap.json', emptyFile(1), version);
  await RoadmapStore.create(memory);
  await waitFor(async () => expect(await inboxDevice.load()).toBeUndefined());
});

it.each([false, true])('US-82 AC14 inbox=%s alone leaves the plan empty and cannot return after erase', async inbox => {
  vi.stubGlobal('indexedDB', database());
  const memory = new MemoryAdapter();
  localStorage.setItem('health_roadmap_backend', memory.id);
  const store = await RoadmapStore.create(memory);
  store.showErase(store.eraseIdentity);
  const now = new Date(), reminders = recordReminderSchedule(store.file, now);
  expect(store.setInbox(inbox, store.eraseIdentity)).toBe(true);
  await store.flush();
  const old = structuredClone(store.file);
  expect(old.profile.fieldStamps?.inbox).toBeDefined();
  expect(old.profile.inbox).toBe(inbox);
  expect(hasSavedRecord(store.loadLatestMeasurements())).toBe(false);
  expect(computeRecordPlan(old, now)).toBeNull();
  expect(recordReminderSchedule(old, now)).toEqual(reminders);
  expect(deviceWrites(old, MEASUREMENT_SOURCES[0])).toEqual([]);
  expect((await store.deleteAllData()).success).toBe(true);
  expect(store.file.profile.inbox).toBeUndefined();
  for (const [a,b] of [[old,store.file], [store.file,old]]) {
    expect(mergeFiles(a, b, { deviceId: 'other', now: now.toISOString() }).profile.inbox).toBeUndefined();
  }
});
