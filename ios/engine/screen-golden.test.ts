// Installed apps take this engine over the air and rely on the exact response shape.
import { DEVICE, NOW, RECORDS, UNITS } from './screen-golden.test-helpers';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import * as planInputsModule from '../../packages/health-core/src/plan-inputs';
import { applyEditJson, historyJson, planJson, screenJson } from './entry';

vi.mock('../../packages/health-core/src/plan-inputs', async (original) => {
  const real = await original<typeof planInputsModule>();
  return { ...real, derivePlanInputs: vi.fn(real.derivePlanInputs) };
});
const derivePlanInputs = vi.mocked(planInputsModule.derivePlanInputs);

// The plan's `ms` is a clock reading. A new row's id is random.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const digest = (text: string) => createHash('sha256').update(text.replace(/"ms":\d+/g, '"ms":0').replace(UUID, 'uuid')).digest('hex');

function answers(): Record<string, string> {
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
  'empty/screen': 'f3c92265f80501f15dc7a77d5ea17e308081072a1a0f42b85cfd8aec33d1361d',
  'empty/screen-units-us': 'cdde1eb552a56aaccdbbb2804db44421cef9df04efc34f1c76bffa0d522acc38',
  'empty/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'empty/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'empty/statin-edit': '249a4d470f0e6cee530cab31793020e1ca57016dd1dea04052b7bd0b33743cf8',
  'typical/screen': 'f27036e67a4120db24b9ae7a858854271a168b200b66e08afe690a16c88436d2',
  'typical/screen-units-us': '1b35f7c3a20df23e652dd12bc1aab1265b385a6ce81c6b640918a3dffcc36893',
  'typical/plan': '38c0936ea6c47342b09046a0e7a43e845333507a897590af20b63fba09951822',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': '781314e97db9b703931e594cf8ac1d5f69e7d288a2c149ca448a832c18157599',
  'tenYears/screen-units-us': '72f56adb9885281d99b12b04950706fc9315200f301c7e521a78ba465660d7e6',
  'tenYears/plan': 'b6eed9d5f38ae5bf6633952d5f07dbac632ab026a65bff03233457a14b4dce88',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': 'eeefaef0c37dec349660314795b832f8443f1329158c9992b73f76e62e6ec727',
  'tenYearsUS/screen-units-us': '6fa004e82f897a74ae6bab82894160462d228373c4d02215eef47b42fbc7ce88',
  'tenYearsUS/plan': 'a797a5b15a9f2ac7b61310b438dbf48b7b54283b3e12e10f943377b550bd56ae',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': '2d19e67e695c97e583dd605896500e7b31dec89e4d605c16a6092dd9fb2947ff',
  'editedTail/screen-units-us': 'e5e8d6c9a3dc1c8bcdd14112b1ad7400aa0c1c0ea99f73bf03f14d5c24812d66',
  'editedTail/plan': '2ac0b1e24622ad0383b6f40f9bfdc4297bfcbcc24d25f0d93b1ea5cae1a1427c',
  'editedTail/bp-history': '25895f0bfd227a365b063b06ea77889cde764d46073cedac9cb0b90d97b070f7',
  'editedTail/statin-edit': 'cb32fab7fb7a26f618bb5ebd5ee1b7c5ce99ec8a2311e108687ae3c86d45cd78',
  'afterErase/screen': 'f85ece4ff2022852d8069d2adbbd27479da5b02127003deb1c1e24bc31a2b1ee',
  'afterErase/screen-units-us': '4f51ebc289aa2b5ea17a1ac16b1f0688f78b27c8d0209aa412bd415b323182c2',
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
    screenJson(text, NOW, DEVICE);
    derivePlanInputs.mockClear();
    screenJson(text, NOW, DEVICE);
    expect(derivePlanInputs).toHaveBeenCalledTimes(1);
  });
});
