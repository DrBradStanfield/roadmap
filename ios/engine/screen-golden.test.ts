// Installed apps take this engine over the air and rely on the exact response shape.
import { DEVICE, NOW, RECORDS, UNITS } from './screen-golden.test-helpers';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as planInputsModule from '../../packages/health-core/src/plan-inputs';
import * as entry from './entry';
import { buildSync } from 'esbuild';
import vm from 'node:vm';
import { LIBRARY_PAGES } from '../../packages/health-core/src/library';
import { read, sample } from '../../packages/health-core/src/medication-provider.fixtures';
import { parityFixtures } from './fixtures.mjs';

vi.mock('../../packages/health-core/src/plan-inputs', async (original) => {
  const real = await original<typeof planInputsModule>();
  return { ...real, derivePlanInputs: vi.fn(real.derivePlanInputs) };
});
const derivePlanInputs = vi.mocked(planInputsModule.derivePlanInputs);

// The plan's `ms` is a clock reading. A new row's id is random.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const digest = (text: string) => createHash('sha256').update(text.replace(/"ms":\d+/g, '"ms":0').replace(UUID, 'uuid')).digest('hex');

function answers({ applyEditJson, historyJson, planJson, screenJson } = entry): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, record] of Object.entries(RECORDS)) {
    const text = JSON.stringify(record);
    out[`${name}/screen`] = digest(screenJson(text, NOW, DEVICE));
    out[`${name}/screen-units-us`] = digest(screenJson(text, NOW, DEVICE, UNITS, true));
    out[`${name}/plan`] = digest((() => { try { return planJson(text, NOW, DEVICE); } catch (error) { return `throws ${String(error)}`; } })());
    out[`${name}/bp-history`] = digest(historyJson(text, 'blood_pressure', NOW, DEVICE));
    out[`${name}/statin-edit`] = digest((() => {
      try { return applyEditJson(text, JSON.stringify({ kind: 'medicationField', field: 'statin', value: 'atorvastatin' }), NOW, DEVICE); } catch (error) { return `throws ${String(error)}`; }
    })());
  }
  return out;
}

const PINNED: Record<string, string> = {
  'empty/screen': '2d722082be7ac791b80e93e2d093790051835762bbd613aaf684c2dad2bc79d8',
  'empty/screen-units-us': '17b1c273c295abffaed22e7e36473976f55334e715ce15b26d566e9920ebccc9',
  'empty/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'empty/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'empty/statin-edit': '249a4d470f0e6cee530cab31793020e1ca57016dd1dea04052b7bd0b33743cf8',
  'typical/screen': '38bb28e5757f5b9fb360256fe439d0c3e6d0dca9cce42e93e5db37bc45084e66',
  'typical/screen-units-us': 'a12e45befda76d056e96f674003300b5164465fc75d58cad3a39253cda55567d',
  'typical/plan': '12b3053c0ad5194bc4344934093f922c0e96712774312ec3b3a0e97e4e362470',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': '6f6cc75f1587500e5dc4aa8f9b90948eecbaadd17b2f608318e9a1f0237150f6',
  'tenYears/screen-units-us': 'e516a8bdefc05fee6b68e8bd8eb536a0b6d9c7c1e187d125978e4b1d3012714f',
  'tenYears/plan': 'fe91029710480a51d674cc04e32eb45b862514b8ee23e75a121c44eb231dccb1',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': '5cc54ba4ae5f208a8672d81efdd2b74794c55e2ba220c78fa895a7cc5885c168',
  'tenYearsUS/screen-units-us': '6b9af36b328237d3fccd4c8b645a6d7abfcfe04b4428f178451efac5126bd234',
  'tenYearsUS/plan': '14959ec1b003e746ae761b52a0aeb246df60694a585a683c28e56f2f893660d5',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': '12bc61c35bfaffa8351f71c753dcbb0e9d361aa826dad4aaa862a8292282e5c8',
  'editedTail/screen-units-us': '3a78c5d637cca5101851dce0be66dcf6f852ae48a055d4dec692be8517d74982',
  'editedTail/plan': 'e0dfd527047322a59d35a9fc8fc013ce38b5b24dd77a42e18800a4a34594fdd8',
  'editedTail/bp-history': '25895f0bfd227a365b063b06ea77889cde764d46073cedac9cb0b90d97b070f7',
  'editedTail/statin-edit': 'cb32fab7fb7a26f618bb5ebd5ee1b7c5ce99ec8a2311e108687ae3c86d45cd78',
  'afterErase/screen': 'fd582f3f8fe7c40cb2910a645ef547b2b6daf2b94727f18d657a59f28b3d8cc9',
  'afterErase/screen-units-us': '72487786c6a367e45de7592f296e4dbd1cf76335b58beddf4dc8d847b3fd8535',
  'afterErase/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'afterErase/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'afterErase/statin-edit': '401f1f6e6c0b6539f6271d2243cc5db65a159e30bcebbdf6b6fe47d6d27ad6bb',
};

describe('US-25 AC58: the screen door answers byte for byte as before', () => {
  it('every touched door, on every synthetic record', () => {
    expect(answers()).toEqual(PINNED);
  });

  it('a screen draw derives the plan inputs once', () => {
    const text = JSON.stringify(RECORDS.typical);
    entry.screenJson(text, NOW, DEVICE);
    derivePlanInputs.mockClear();
    entry.screenJson(text, NOW, DEVICE);
    expect(derivePlanInputs).toHaveBeenCalledTimes(1);
  });
});

it('US-83 AC1: screen and plan goldens without locale data', () => {
  const code = buildSync({ entryPoints: ['ios/engine/entry.ts'], bundle: true, write: false, format: 'iife',
    globalName: 'doors', define: { __ENGINE_VERSION__: '1' } }).outputFiles[0].text;
  const calls: string[] = [];
  const ctx = vm.createContext({ Intl: undefined, calls, crypto });
  vm.runInContext(`
    for (const [type, names] of [[String, ['localeCompare']], [Number, ['toLocaleString']],
      [Date, ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']]]) {
      for (const name of names) type.prototype[name] = () => { calls.push(name); throw Error(name); };
    }
  `, ctx);
  vm.runInContext(code, ctx);
  expect(answers(ctx.doors)).toEqual(PINNED);
  function parity(doors: typeof entry, record: unknown) {
    try {
      const plan = doors.planJson(JSON.stringify(record), '2026-10-21T12:30:00.000Z', 'ios-parity');
      return [digest(plan), digest(doors.sectionsJson(plan))];
    } catch (error) { return String(error); }
  }
  for (const record of Object.values(parityFixtures(RECORDS.typical))) {
    expect(parity(ctx.doors, record)).toEqual(parity(entry, record));
  }
  const doors: typeof entry = ctx.doors;
  const provider = JSON.stringify(read(sample('Lipitor', { authoredOn: '2026-09-03' })));
  const list = doors.medicationListJson(provider, NOW, DEVICE);
  expect(list).toContain('3 Sept 2026');
  expect(list).toBe(entry.medicationListJson(provider, NOW, DEVICE));
  expect(doors.medicationReviewJson(provider, DEVICE, false, NOW, DEVICE))
    .toBe(entry.medicationReviewJson(provider, DEVICE, false, NOW, DEVICE));
  const observation = { resourceType: 'Observation', id: 'test', status: 'final', effectiveDateTime: '2026-09-03',
    code: { coding: [{ system: 'http://loinc.org', code: '13457-7' }] },
    valueQuantity: { value: 2.6, unit: 'mmol/L', system: 'http://unitsofmeasure.org', code: 'mmol/L' } };
  const edit = JSON.stringify({ kind: 'healthRecords', records: [
    { sourceId: 'fiction', resourceType: 'Observation', fhirVersion: '4.0.1', json: JSON.stringify(observation) },
  ] });
  const text = JSON.stringify(RECORDS.empty);
  const imported = doors.applyEditJson(text, edit, NOW, DEVICE);
  expect(imported).toContain('3 Sept 2026');
  expect(digest(imported)).toBe(digest(entry.applyEditJson(text, edit, NOW, DEVICE)));
  for (const { id } of LIBRARY_PAGES) expect(doors.libraryReadingJson(id)).toBe(entry.libraryReadingJson(id));
  expect(JSON.parse(doors.libraryFigureJson('muscleProtein')).scene.layers[27].transform.translate.frames[12].value[1]).toBe(0.405312);
  expect(doors.labSearchJson('a')).toBe(entry.labSearchJson('a'));
  expect(doors.remindersJson(provider, NOW, DEVICE)).toBe(entry.remindersJson(provider, NOW, DEVICE));
  expect(calls).toEqual([]);
});
