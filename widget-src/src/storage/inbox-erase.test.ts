// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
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
  const kept = { account:'one', erase:'[0,null]', revision:'r', kind:'unlisted' as const };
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
