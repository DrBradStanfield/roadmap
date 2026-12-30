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
  'empty/screen': '04e2f8cab51adae63b107ef98ad51bd6c7316d1a4e8107f6a874520467cae3c6',
  'empty/screen-units-us': 'f2835f5acb71693150607e8f694d80794cf4e6f544691ec484d251e19804c55d',
  'empty/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'empty/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'empty/statin-edit': '249a4d470f0e6cee530cab31793020e1ca57016dd1dea04052b7bd0b33743cf8',
  'typical/screen': '6b29e1bf80bff125afb5618f90e8f31946d6772a320bcfd1d91500409f0c424b',
  'typical/screen-units-us': '2b9ba358c0e6d4b1e9ce4189d85dc9747326a217feb04a4325c7ff0c9f10c2fc',
  'typical/plan': 'f28f9a82d6baef4b8eee3f542fe6b5f9d68a64c1827eaadba5e4fb33893c18c6',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': '9c5e7b769a678686e493f97682db7ca47e51820bff31983608fc7fa5b7c22e47',
  'tenYears/screen-units-us': 'f1995fde9afab27bedff8fb05ea03819a6b80113cc1482a5b5f3d13294fafbc7',
  'tenYears/plan': '2e6914ca12729c21e791eb459f71e81cf1993bf01989abf67a3f3756e9fe1bf5',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': 'bf9e3b0c12f3447185ab9d1df267ba109913576d53546518c8368e66bd5356f6',
  'tenYearsUS/screen-units-us': 'ae6d54de71fc1ec05715ef879368e79af24ff82611f447b13efb3f0ce704a483',
  'tenYearsUS/plan': '4be26c12e5e18df53d2c266cc949c7215f31f8f1bcf1da20a8e192225aeec839',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': '17099173205496ad45958f0fe93a069fd46889ae9632484242581f4350b9fde5',
  'editedTail/screen-units-us': '8cd10733840a6eeddf29a27653ae563552b20dd5c50bb90761288c59826fb31e',
  'editedTail/plan': '10fc06402279e10acd383ff613bd0c43175bfa799332895621eef5e071bb7f60',
  'editedTail/bp-history': '25895f0bfd227a365b063b06ea77889cde764d46073cedac9cb0b90d97b070f7',
  'editedTail/statin-edit': 'cb32fab7fb7a26f618bb5ebd5ee1b7c5ce99ec8a2311e108687ae3c86d45cd78',
  'afterErase/screen': '99fcecffb28119dd17f85a2f506e11dade9ce13b62f70a0defc6e1d954e001b1',
  'afterErase/screen-units-us': '524e02e91dea43b4d80ed857f0a7ec1229302bde4cd155024df968b52179fffa',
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
