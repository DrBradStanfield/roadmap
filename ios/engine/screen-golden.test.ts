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
  'typical/screen': 'afd8fdd0c900960d248b747573a83016a763e25d9b228bfd41c8d43acc49083d',
  'typical/screen-units-us': 'd5fdf4ad223e254a3734885d2ce6ae6898808752e5c6bf06b4e9d0014420fe27',
  'typical/plan': 'f28f9a82d6baef4b8eee3f542fe6b5f9d68a64c1827eaadba5e4fb33893c18c6',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': '1f0409b399a586672823863453b93f392e797937cbf2d738099b38382cd88a4b',
  'tenYears/screen-units-us': '67437b6fa3b96c2f18bf0b407e23d9bb1a1bc967561c5a1240d00e59295a5f27',
  'tenYears/plan': '2e6914ca12729c21e791eb459f71e81cf1993bf01989abf67a3f3756e9fe1bf5',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': '40f75d0849e1ea2ec0635d8d90c052ba1857dfd337913bb0d3b138532c897a7e',
  'tenYearsUS/screen-units-us': 'bfb1b3ae2e25d7315066843068fe5d9c5cc189c4a595b31c20604d2b93807f91',
  'tenYearsUS/plan': '4be26c12e5e18df53d2c266cc949c7215f31f8f1bcf1da20a8e192225aeec839',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': '857bd10cbcbed41499d5d13869dba77b3bb25151cd134a6001582525b48e47ed',
  'editedTail/screen-units-us': '8a9e801019cf54f0e3398096b9aabf9f9f170e6d0f0a375873ddbb6b6905293a',
  'editedTail/plan': '10fc06402279e10acd383ff613bd0c43175bfa799332895621eef5e071bb7f60',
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
