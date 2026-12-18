// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { createEmptyFile, createMeasurement } from '@roadmap/health-core/roadmap-file';
import { BACKEND_KEY } from './web-record-host';
import { RoadmapStore } from './roadmap-store';

const market = vi.hoisted(() => ({ SHOPIFY_SURFACE: false, country: 'US' }));
vi.mock('../lib/build-flags', () => market);
vi.mock('../lib/market-country', () => ({ getMarketCountry: () => market.country }));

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

async function open(record = sample(), cloud = new MemoryCloud()) {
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

it('previews height over frozen saved rows and reads ratios separately', async () => {
  const store = await open();
  freeze(store.file);
  const saved = store.recordScreen(now, {});
  const shown = store.recordScreen(now, {}, { inputs: { heightCm: 200, weightKg: 80 } });
  expect(shown).not.toHaveProperty('whtr');
  expect(store.loadDerivedSeries({ heightCm: 200 }, now).whtr[0].ratio).toBe(0.45);
  expect(shown.myData.vitals).toBe(saved.myData.vitals);
  expect(shown.myData.documents).toBe(saved.myData.documents);
  expect(shown.myData.vitals.find(row => row.metric === 'weight')).toMatchObject({ latest: { day: '2026-10-20', value: '90.0' }, previous: '92.0' });
  expect(shown.myData.planRows.weightTarget).toBe('BMI 20');
  for (const heightCm of [300, undefined]) {
    const refused = store.recordScreen(now, {}, { inputs: { heightCm } });
    expect(refused.plan).toMatchObject({ planError: true });
    expect(store.loadDerivedSeries({}, now).whtr[0].ratio).toBe(0.5);
  }
  expect(store.file.profile.heightCm).toBe(180);
  expect(store.saveStatus).toBe('saved');
});

it('ignores unconfirmed waist and pressure but reads confirmed lists', async () => {
  const store = await open();
  const draft = { inputs: { waistCm: 120, systolicBp: 120 } };
  const saved = store.recordScreen(now, {});
  expect(store.recordScreen(now, {}, draft)).toBe(saved);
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
  const before = store.recordScreen(tomorrow, units);
  store.saveChangedMeasurements({ heightCm: 200 }, { heightCm: 180 }, store.shownErase);
  const edited = store.recordScreen(tomorrow, units);
  expect(edited).not.toBe(before);
  expect(edited.myData.profile.height).not.toBe(before.myData.profile.height);
  localStorage.setItem(BACKEND_KEY, 'memory');
  expect(await store.deleteAllData()).toMatchObject({ success: true });
  expect(store.recordScreen(tomorrow, units).myData.profile.height).toBeNull();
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

it('honours a pending master unit switch and field choices', async () => {
  const store = await open();
  const saved = store.recordScreen(now, {});
  const inputs = { unitSystem: 'conventional' } as const;
  const shown = store.recordScreen(now, {}, { inputs });
  expect(shown.myData.unitSystem).toBe('conventional');
  expect(shown.myData.profile.feetInches).not.toBeNull();
  expect(shown.plan).not.toEqual(saved.plan);
  const weight = (screen: typeof saved) => screen.myData.vitals.find(row => row.metric === 'weight')?.unit;
  expect(weight(shown)).toBe('lbs');
  expect(weight(store.recordScreen(now, { weight: 'si' }, { inputs }))).toBe(weight(saved));
  expect(store.file.profile.unitSystem).not.toBe('conventional');
});

it('reuses reordered confirmed inputs and choices and freezes the shared answer', async () => {
  const store = await open();
  const first = store.recordScreen(now, { waist: 'si', weight: 'si' }, { inputs: { heightCm: 190, weightKg: 85 } });
  expect(store.recordScreen(now, { weight: 'si', waist: 'si' },
    { inputs: { weightKg: 85, waistCm: 120, heightCm: 190 } })).toBe(first);
  expect(() => { first.myData.profile.height = null; }).toThrow(TypeError);
  expect(store.recordScreen(now, {}, { inputs: {} }).plan).toHaveProperty('sections');
  expect(store.recordScreen(now, {}, { inputs: { heightCm: undefined } }).plan).toHaveProperty('planError');
});

it('invalidates after a merge from another device', async () => {
  const cloud = new MemoryCloud();
  const store = await open(sample(), cloud);
  const before = store.recordScreen(now, {});
  const other = await RoadmapStore.create(new MemoryAdapter(cloud));
  await other.bloodTablesUnified;
  other.saveChangedMeasurements({ heightCm: 200 }, { heightCm: 180 }, other.shownErase);
  await other.flush();
  vi.useFakeTimers();
  try {
    vi.setSystemTime(Date.now() + 10000);
    expect(await store.refreshFromRemote()).toBe(true);
    expect(store.recordScreen(now, {}).myData.profile.height).not.toBe(before.myData.profile.height);
  } finally {
    vi.useRealTimers();
  }
});

it('invalidates when the shop market changes', async () => {
  market.SHOPIFY_SURFACE = true;
  try {
    const store = await open();
    const us = store.recordScreen(now, {});
    expect(us.plan).toHaveProperty('usProducts');
    market.country = 'NZ';
    expect(store.recordScreen(now, {}).plan).not.toHaveProperty('usProducts');
  } finally {
    market.SHOPIFY_SURFACE = false;
    market.country = 'US';
  }
});
