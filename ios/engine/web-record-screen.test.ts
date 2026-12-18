/// <reference types="vite/client" />
import { expect, it } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '../../packages/health-core/src/memory-adapter';
import { ROADMAP_FILE_NAME } from '../../packages/health-core/src/adapter';
import { screenJson } from './entry';
import { RECORDS, NOW, DEVICE } from './screen-golden.test-helpers';
import { RoadmapStore } from '../../widget-src/src/storage/roadmap-store';

it.each([['ten years', RECORDS.tenYears], ['schema one', RECORDS.typical]] as const)('matches phone rows for %s', async (_, record) => {
  const cloud = new MemoryCloud();
  const json = JSON.stringify(record);
  cloud.files.set(ROADMAP_FILE_NAME, { json, version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  await store.bloodTablesUnified;
  const choices = { weight: 'conventional' } as const;
  const phone = JSON.parse(screenJson(json, NOW, DEVICE, JSON.stringify(choices)));
  const { myData } = store.recordScreen(new Date(NOW), choices);
  for (const key of ['vitals', 'bloodTests', 'labTests', 'psa', 'egfr', 'planRows'] as const) {
    expect(myData[key]).toEqual(phone.myData[key]);
  }
});
