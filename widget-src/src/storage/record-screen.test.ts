// @vitest-environment jsdom
import { buildRecordScreen } from '@roadmap/health-core/record-screen';
import { subjectKey } from '../lib/my-data-rows';
import { screenReader } from './record-screen';
import { expect, it, vi } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { createEmptyFile, createLabValue, createMeasurement } from '@roadmap/health-core/roadmap-file';
import { BACKEND_KEY } from './web-record-host';
import { RoadmapStore } from './roadmap-store';

const market = vi.hoisted(() => ({ SHOPIFY_SURFACE: false, country: 'US' }));
vi.mock('../lib/build-flags', () => market);
vi.mock('../lib/market-country', () => ({ getMarketCountry: () => market.country, getPageSurface: () => 'doctor' }));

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
  expect(store.loadDerivedSeries({ heightCm: 200 }).whtr[0].ratio).toBe(0.45);
  expect(shown.myData.vitals).toBe(saved.myData.vitals);
  expect(shown.myData.documents).toBe(saved.myData.documents);
  expect(shown.myData.vitals.find(row => row.metric === 'weight')).toMatchObject({ latest: { day: '2026-10-20', value: '90.0' }, previous: '92.0' });
  expect(shown.myData.planRows.weightTarget).toBe('BMI 20');
  for (const heightCm of [300, undefined]) {
    const refused = store.recordScreen(now, {}, { inputs: { heightCm } });
    expect(refused.plan).toMatchObject({ planError: true });
    expect(store.loadDerivedSeries({}).whtr[0].ratio).toBe(0.5);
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
  expect(store.recordScreen(new Date(2026, 9, 21, 12, 14), {})).toBe(first);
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

it('omits products on Pages even in a US market (US-80 AC2)', async () => {
  const { plan, supplementMenu } = (await open()).recordScreen(now, {});
  expect(plan).toHaveProperty('sections');
  expect(plan).not.toHaveProperty('usProducts');
  expect(supplementMenu?.rows.map(row => row.product)).toEqual(Array(13).fill(null));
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
    // US-80: the products are the Supplements list's, never the web plan's cards.
    const us = store.recordScreen(now, {});
    expect(us.plan).not.toHaveProperty('usProducts');
    expect(us.supplementMenu?.rows[0].key).toBe('product_microvitamin_plus');
    market.country = 'NZ';
    expect(store.recordScreen(now, {}).supplementMenu?.rows[0].key).toBe('microvitamin');
  } finally {
    market.SHOPIFY_SURFACE = false;
    market.country = 'US';
  }
});

it('US-80 AC27: an active potassium supplement in the record leaves the drink out of the Shopify list; its link has no UTM tag', async () => {
  market.SHOPIFY_SURFACE = true;
  try {
    const plain = (await open()).recordScreen(now, {}).supplementMenu!;
    expect(plain.rows.find(row => row.key === 'product_potassium_fiber_drink')?.product?.link?.url).toBe('https://microvitamin.com/products/potassium-fiber-drink');
    const file = sample();
    file.supplements.push({ id: 'k', supplementKey: 'custom_potassium_citrate', supplementName: 'Potassium citrate', doseValue: null, doseUnit: null,
      status: 'active', startedAt: now.toISOString(), updatedAt: now.toISOString(), deviceId: 'seed' } as (typeof file.supplements)[number]);
    const rows = (await open(file)).recordScreen(now, {}).supplementMenu!.rows.map(row => row.key);
    expect(rows).toEqual(plain.rows.map(row => row.key).filter(key => key !== 'product_potassium_fiber_drink'));
  } finally {
    market.SHOPIFY_SURFACE = false;
  }
});

it.each([
  ['Auckland birth month', 'Pacific/Auckland', '2026-11-01T14:00:00+13:00', 1981, 11, null],
  ['Auckland screening month', 'Pacific/Auckland', '2026-11-01T14:00:00+13:00', 1981, 11, '2026-11'],
  ['Auckland minute after a due month begins', 'Pacific/Auckland', '2026-11-01T00:01:00+13:00', 1970, 6, '2025-11'],
  ['New York 18th birthday month', 'America/New_York', '2026-11-01T01:00:00-04:00', 2008, 11, null],
] as const)('matches the real instant in the %s', async (_, zone, instant, birthYear, birthMonth, lastTest) => {
  vi.stubEnv('TZ', zone);
  try {
    const at = new Date(instant);
    expect(at.getDate()).toBe(1);
    const file = sample();
    Object.assign(file.profile, { birthYear, birthMonth });
    if (lastTest) Object.assign(file.screenings, { colorectalMethod: 'fit_annual', colorectalLastDate: lastTest });
    const store = await open(file);
    // The web keeps its list's menu beside the answer (US-80); the rest is the shared screen.
    const { supplementMenu: menu, ...shown } = store.recordScreen(at, {});
    expect(menu).toBeDefined();
    expect(shown).toEqual(buildRecordScreen(store.file, at.toISOString(), {}, {
      idOf: subjectKey, documentShelf: () => ({ scans: [], others: [] }),
    }));
  } finally {
    vi.unstubAllEnvs();
  }
});

it('shares a UTC slot and refreshes across UTC midnight', async () => {
  vi.stubEnv('TZ', 'Pacific/Auckland');
  try {
    const store = await open();
    const read = (iso: string) => store.recordScreen(new Date(iso), {});
    const first = read('2026-10-31T23:59:59Z');
    expect(read('2026-10-31T23:45:00Z')).toBe(first);
    expect(read('2026-11-01T00:00:00Z')).not.toBe(first);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('separates fresh sessions with equal revision and erase identity', async () => {
  let session = (await open())['session'];
  const read = screenReader(() => session);
  const first = read(now, {});
  const next = (await open())['session'];
  expect([next.recordRevision, next.eraseIdentity]).toEqual([session.recordRevision, session.eraseIdentity]);
  session = next;
  expect(read(now, {})).not.toBe(first);
});

it('US-73 AC30 skips starts and upcoming answers and names a single overdue screening', async () => {
  const file = sample();
  Object.assign(file.screenings, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-09' });
  expect((await open(file)).recordScreen(now, {}).myData.firstDue).toBeUndefined();
  file.screenings.colorectalLastDate = '2025-09';
  expect((await open(file)).recordScreen(now, {}).myData.firstDue).toEqual({ id: 'colorectal', text: 'Colorectal screening is due' });
});

it('US-73 AC30 sends the oldest row and remaining count to the phone', async () => {
  const file = sample();
  file.profile.sex = 'female';
  Object.assign(file.screenings, { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-09',
    breastFrequency: 'annual', breastLastDate: '2023-04', cervicalMethod: 'pap_every_3yr', cervicalLastDate: '2022-05' });
  expect((await open(file)).recordScreen(now, {}).myData.firstDue).toEqual({ id: 'breast', text: 'Mammogram is due and 2 more' });
});

it('US-17 AC20 shows only matching Settings reminders on value pages', async () => {
  const file = sample();
  for (const [metricName, recordedAt] of [['ldl', '2026-09-01'], ['hba1c', '2024-10-01']]) {
    file.labValues.push({ id: metricName, metricName, recordedAt, createdAt: now.toISOString(), value: 4, core: true,
      unit: metricName === 'hba1c' ? 'mmol/mol' : 'mmol/L', status: 'active', source: 'manual', correctsId: null, referenceLow: null, referenceHigh: null });
  }
  const { testDates } = (await open(file)).recordScreen(now, {}).myData;
  expect(testDates.ldl).toBe('Lipid panel blood test · Sep 2027');
  expect(testDates.hba1c).toBe('HbA1c blood test · Due now');
  expect(testDates.creatinine).toBeUndefined();
  expect(testDates.psa).toBeUndefined();
});

it('US-73 AC31: a typed blood pressure neither raises nor clears a safety card; a typed bleeding answer raises its own', async () => {
  const store = await open();
  expect(store.recordScreen(now, {}, { inputs: { systolicBp: 186, diastolicBp: 122 } }).alerts).toBeUndefined();
  const day = '2026-10-21';
  store.bulkSaveMeasurements([
    { metricType: 'systolic_bp', value: 186, recordedAt: day, source: 'manual' }, { metricType: 'diastolic_bp', value: 122, recordedAt: day, source: 'manual' },
  ], store.shownErase);
  const crisis = store.recordScreen(now, {}).alerts;
  expect(crisis?.map((card) => card.id)).toEqual(['bp-crisis']);
  expect(store.recordScreen(now, {}, { inputs: { systolicBp: 120, diastolicBp: 80 } }).alerts).toEqual(crisis);
  const typed = store.recordScreen(now, {}, { inputs: { sex: 'female', birthYear: 1970 }, screenings: [{ screeningKey: 'endometrial_abnormal_bleeding', value: 'yes_need_to_report' }] });
  expect(typed.alerts?.map((card) => card.id)).toEqual(['bp-crisis', 'screening-endometrial-bleeding']);
});

// The page always passes a draft, even while nobody types.
it.each([[5.4, true], [5.5, false]])('US-07 AC39: a potassium of %s shows the foods card and the drink: %s', async (value, shown) => {
  market.SHOPIFY_SURFACE = true;
  try {
    const record = sample();
    for (const [metricName, lab, unit] of [['egfr', 90, 'mL/min/1.73m²'], ['Potassium', value, 'mmol/L']] as const) {
      record.labValues.push(createLabValue({ id: metricName, metricName, value: lab, unit, recordedAt: '2026-10-20', createdAt: now.toISOString() }));
    }
    const store = await open(record);
    for (const draft of [undefined, { inputs: { heightCm: 180, unitSystem: 'si' as const }, medications: [], screenings: [] }]) {
      const screen = JSON.stringify(store.recordScreen(now, {}, draft));
      expect([screen.includes('"high-potassium"'), screen.includes('product_potassium_fiber_drink')]).toEqual([shown, shown]);
    }
  } finally {
    market.SHOPIFY_SURFACE = false;
  }
});

it('US-73 AC31: the web record shows saved potassium and kidney alerts without height', async () => {
  const file = sample();
  delete file.profile.heightCm;
  const createdAt = now.toISOString();
  file.labValues = [
    createLabValue({ id: 'k', metricName: 'Potassium', value: 6.4, unit: 'mmol/L', recordedAt: '2026-10-19', createdAt }),
    createLabValue({ id: 'g', metricName: 'egfr', value: 29, unit: 'mL/min/1.73m²', recordedAt: '2026-10-18', createdAt }),
  ];
  expect((await open(file)).recordScreen(now, {}).alerts).toMatchObject([
    { id: 'potassium-alert', readingDate: 'Reading from 19 October 2026' },
    { id: 'egfr-low', readingDate: 'Reading from 18 October 2026' },
  ]);
});
