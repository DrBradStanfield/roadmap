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
  'typical/screen': 'd3db3984b54edb1f6816b9425a63c9f7c5dc5ac046fab2db73782209c6bbc13b',
  'typical/screen-units-us': '08e7a5ca4fafd1da9aa1cbbe38d88779d6b1f5e1676b2d62ba15da0358d31e8f',
  'typical/plan': '38c0936ea6c47342b09046a0e7a43e845333507a897590af20b63fba09951822',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': 'abf7e3d2d4b9e5d51544ab29678a5ed3d21cdd93e2b076bce770061547dce9e2',
  'tenYears/screen-units-us': '3e4038e265af90238fc2b2954bc969a499957417f454914b4d6f9e12d03b96a1',
  'tenYears/plan': 'b6eed9d5f38ae5bf6633952d5f07dbac632ab026a65bff03233457a14b4dce88',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': '4d7f59ce6a49cae9df86562f42f0eedee9623e7eb3184c63922c9ec7236a1f08',
  'tenYearsUS/screen-units-us': '60adae6b98b54bd15a78e697437edc33fd3a6c92893f1cb3a1e8e5678dc2499f',
  'tenYearsUS/plan': 'a797a5b15a9f2ac7b61310b438dbf48b7b54283b3e12e10f943377b550bd56ae',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': 'b759bc4c27e7f95b4d5637b6b97e8fd01d3883e54a8efcf20a78a12403d5bc5a',
  'editedTail/screen-units-us': 'b5875a2860ead446a199d52c3e05ce636725f61b1381936b637df39de33dbfe6',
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
