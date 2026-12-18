// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { createEmptyFile, createMeasurement } from '@roadmap/health-core/roadmap-file';
import { BACKEND_KEY } from './web-record-host';
import { RoadmapStore } from './roadmap-store';

vi.mock('../lib/build-flags', () => ({ SHOPIFY_SURFACE: false }));
vi.mock('../lib/market-country', () => ({ getMarketCountry: () => 'US' }));

const now = new Date(2026, 9, 21, 12);
function sample() {
  const file = createEmptyFile({ deviceId: 'seed', now: now.toISOString() });
  Object.assign(file.profile, { heightCm: 180, birthYear: 1970, sex: 'male' });
  for (const metricType of ['waist', 'weight']) {
    for (const [day, value] of [['2026-10-19', 92], ['2026-10-20', 90]] as const) {
      file.measurements.push(createMeasurement({ id: metricType + day, metricType, value, recordedAt: day, createdAt: now.toISOString() }));
    }
  }
  return file;
}

async function open(record = sample()) {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(record), version: 1 });
  const store = await RoadmapStore.create(new MemoryAdapter(cloud));
  await store.bloodTablesUnified;
  return store;
}

function freeze(value: unknown) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
}

it('previews height over frozen saved rows and keeps the saved ratio on refusal', async () => {
  const store = await open();
  freeze(store.file);
  const saved = store.recordScreen(now, {});
  const shown = store.recordScreen(now, {}, { inputs: { heightCm: 200, weightKg: 80 } });
  expect(shown.whtr.rows[0].number).toBe(0.45);
  expect(shown.myData.vitals).toBe(saved.myData.vitals);
  expect(shown.myData.documents).toBe(saved.myData.documents);
  expect(shown.myData.vitals.find(row => row.metric === 'weight')).toMatchObject({ latest: { day: '2026-10-20', value: '90.0' }, previous: '92.0' });
  expect(shown.myData.planRows.weightTarget).toBe('BMI 20');
  for (const heightCm of [300, undefined]) {
    const refused = store.recordScreen(now, {}, { inputs: { heightCm } });
    expect(refused.plan).toMatchObject({ planError: true });
    expect(refused.whtr).toEqual(saved.whtr);
  }
  expect(store.file.profile.heightCm).toBe(180);
  expect(store.saveStatus).toBe('saved');
});

it('ignores a partial grid and chat prefills but reads confirmed lists', async () => {
  const store = await open();
  const draft = { inputs: { waistCm: 120, systolicBp: 120 }, grid: { weightKg: 40 } };
  const saved = store.recordScreen(now, {});
  expect(store.recordScreen(now, {}, draft)).toEqual(saved);
  const shown = store.recordScreen(now, {}, {
    medications: [{ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20 }],
    screenings: [{ screeningKey: 'colorectal_method', value: 'fit_annual' }],
  });
  expect(shown.myData.medicines).toContainEqual(expect.objectContaining({ drug: 'atorvastatin' }));
  expect(shown.myData.screenings).not.toEqual(saved.myData.screenings);
});

it('caches until units, local midnight, edit or erase change the answer', async () => {
  const store = await open();
  const first = store.recordScreen(now, {});
  expect(store.recordScreen(new Date(2026, 9, 21, 23, 59), {})).toBe(first);
  const units = { weight: 'conventional' } as const;
  const us = store.recordScreen(now, units);
  expect(us.myData.vitals.find(row => row.metric === 'weight')?.unit).toBe('lbs');
  const tomorrow = new Date(2026, 9, 22);
  expect(store.recordScreen(tomorrow, units)).not.toBe(us);
  store.saveChangedMeasurements({ heightCm: 200 }, { heightCm: 180 }, store.shownErase);
  expect(store.recordScreen(tomorrow, units).whtr.rows[0].number).toBe(0.45);
  localStorage.setItem(BACKEND_KEY, 'memory');
  expect(await store.deleteAllData()).toMatchObject({ success: true });
  expect(store.recordScreen(tomorrow, units).whtr.rows).toEqual([]);
});

it('omits products on Pages even in a US market', async () => {
  const { plan } = (await open()).recordScreen(now, {});
  expect(plan).toHaveProperty('sections');
  expect(plan).not.toHaveProperty('usProducts');
});

it('uses the typed creatinine day for the plan and keeps the lab page and saved eGFR', async () => {
  const file = sample();
  file.labValues.push({
    id: 'lab', metricName: 'egfr', unit: 'mL/min/1.73m²', value: 80, recordedAt: '2026-10-21', createdAt: now.toISOString(),
    referenceLow: null, referenceHigh: null, source: 'lab_import', status: 'active', correctsId: null,
  });
  const store = await open(file);
  const draft = { inputs: { creatinine: 300 } };
  const same = store.recordScreen(now, {}, draft);
  const later = store.recordScreen(new Date(2026, 9, 22), {}, draft);
  expect(same.myData.planRows).toMatchObject({ egfrOpens: 'lab:egfr', egfrHides: 'lab:egfr', tilePages: { waist: ['whtr'] } });
  expect(same.myData.egfr).toMatchObject({ source: 'lab', day: '2026-10-21' });
  expect(later.myData.egfr).toEqual(same.myData.egfr);
  const protein = ({ plan }: typeof same) => 'tiles' in plan && plan.tiles.find(t => t.key === 'protein')?.value;
  expect(protein(same)).not.toEqual(protein(later));
});
