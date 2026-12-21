/// <reference types="vite/client" />
import { expect, it } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '../../packages/health-core/src/memory-adapter';
import { ROADMAP_FILE_NAME } from '../../packages/health-core/src/adapter';
import { appAlcoholQuestion } from '../../packages/health-core/src/alcohol-question-words';
import { movedRecord } from './my-data';
import { screenJson } from './entry';
import { RECORDS, NOW, DEVICE, UNITS } from './screen-golden.test-helpers';
import { RoadmapStore } from '../../widget-src/src/storage/roadmap-store';

it.each(Object.entries(RECORDS))('matches the phone screen for %s', async (_, record) => {
  const cloud = new MemoryCloud();
  const json = JSON.stringify(record);
  cloud.files.set(ROADMAP_FILE_NAME, { json, version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  await store.bloodTablesUnified;
  for (const units of ['{}', UNITS]) {
    // Check the bridge-only additions before comparing the entire shared answer.
    const phone = JSON.parse(screenJson(json, NOW, DEVICE, units), (key, value) => {
      if (key !== 'alcoholQuestion') return value;
      expect(value).toEqual(appAlcoholQuestion(store.file.profile.alcohol ?? undefined, false));
      return undefined;
    });
    expect(phone.movedRecord ?? null).toBe(movedRecord(json, NOW, DEVICE));
    delete phone.plan.ms;
    delete phone.movedRecord; // migration payload returned only by the bridge
    // The web keeps its supplement list's menu beside the shared answer (US-80); the rest matches the phone's.
    const { supplementMenu, ...web } = store.recordScreen(new Date(NOW), JSON.parse(units));
    expect(supplementMenu !== undefined).toBe('sections' in web.plan); // no plan, no list
    expect(JSON.parse(JSON.stringify(web))).toEqual(phone);
  }
});
