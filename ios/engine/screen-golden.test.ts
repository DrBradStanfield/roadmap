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
  'typical/screen': '81e05d10f29e31030f8b543c8c853f5f6518da078b7c5157abb1de50b4a5078f',
  'typical/screen-units-us': '2cb071f082bde1fab45a4cabbe75327f32ecc2fca3c9484c37756e39d03ddd8e',
  'typical/plan': 'f28f9a82d6baef4b8eee3f542fe6b5f9d68a64c1827eaadba5e4fb33893c18c6',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': '7fa54d7a0b12271b2730c0f97aba0412181f700885d7aaf20022ed2e4a291b15',
  'tenYears/screen-units-us': 'c668ad7d8a8061c05aeb9a89b7bc1a8fb8dbcc9b70107b0835e1cc8263dbdf0d',
  'tenYears/plan': '2e6914ca12729c21e791eb459f71e81cf1993bf01989abf67a3f3756e9fe1bf5',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': 'e4b0d354142ef55cd46ddb5afdbcc05e24280635e5a81ce9d376d89904cb7bb5',
  'tenYearsUS/screen-units-us': '1ffe7e39f0f1f419b75b41f4c90c8db48905821aa41942ba54813178a281a74a',
  'tenYearsUS/plan': '4be26c12e5e18df53d2c266cc949c7215f31f8f1bcf1da20a8e192225aeec839',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': 'f06d1af0ff7297ab72814f62495a372e1ff34417219505abcbe72e091db1089c',
  'editedTail/screen-units-us': 'b01cc98f95c39202506b788df4f17004be1833e505d7a7d2f49c621ef633a9b1',
  'editedTail/plan': '10fc06402279e10acd383ff613bd0c43175bfa799332895621eef5e071bb7f60',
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
