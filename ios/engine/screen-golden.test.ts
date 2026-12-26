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
  'empty/screen': 'd00acdef49631a869225dd4d58d19f6ac31136f8ca06d5c4081b96624cb8f798',
  'empty/screen-units-us': '8d6e7a17f4aea3fdcf6c38562019bbba03c17873b2da52ca5f71b0afc60a71ed',
  'empty/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'empty/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'empty/statin-edit': '249a4d470f0e6cee530cab31793020e1ca57016dd1dea04052b7bd0b33743cf8',
  'typical/screen': '616deb3c35ed63da8aa91602f0367083f27cd0d4faa91d9ded7d1f2a1cc520a1',
  'typical/screen-units-us': '3ed9b54444fa8491a82685ca9520279f025ae50c3a11a87dbf2f3ea18cca53f0',
  'typical/plan': '38c0936ea6c47342b09046a0e7a43e845333507a897590af20b63fba09951822',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': '239a3e28b9e57f2634bfc4cbcf69651b9ad5bb146150fc0e4279ca7724c37bb4',
  'tenYears/screen-units-us': '210fbf0801e3e13ab7c1a58221aa8b28039719aa5b79e9bb697ce0e9fe8a9e3f',
  'tenYears/plan': 'b6eed9d5f38ae5bf6633952d5f07dbac632ab026a65bff03233457a14b4dce88',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': '1db71a8160f6580945cbe55e32f8e56f4a56d8fc9c24868a6772c6e30f3bfeaf',
  'tenYearsUS/screen-units-us': '1e94b6f3ee2235828b8996f39a0a1707c683e4196d91716e4ed82fa1fd8c267b',
  'tenYearsUS/plan': 'a797a5b15a9f2ac7b61310b438dbf48b7b54283b3e12e10f943377b550bd56ae',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': 'ac0c9b5cf121d7024adc34c02808f3758a8f8302d77ed8fdf7468092fee9b052',
  'editedTail/screen-units-us': '938fabd9764b5be460b178d1ed87ca5efc198453f2103aabde140f8e1d2aaaba',
  'editedTail/plan': '2ac0b1e24622ad0383b6f40f9bfdc4297bfcbcc24d25f0d93b1ea5cae1a1427c',
  'editedTail/bp-history': '25895f0bfd227a365b063b06ea77889cde764d46073cedac9cb0b90d97b070f7',
  'editedTail/statin-edit': 'cb32fab7fb7a26f618bb5ebd5ee1b7c5ce99ec8a2311e108687ae3c86d45cd78',
  'afterErase/screen': 'f7f01e2700e9c21f888e7bc361a154c0e360d68759dd190f06e3c09230d14fbc',
  'afterErase/screen-units-us': 'b57e7214e847ec6ee1df4d54c8311883b47112c49ccf9538a40367433259e30f',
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
