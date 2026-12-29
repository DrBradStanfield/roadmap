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
  'empty/screen': '44abc1384a17b3e6a51addae659d1b8739fd4da7b97b8b5296c05abab8e83de7',
  'empty/screen-units-us': '13bf8f7872fc8d2d1da47fec9b0bb434eab2dbe2aada9263866838506f6c2551',
  'empty/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'empty/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'empty/statin-edit': '249a4d470f0e6cee530cab31793020e1ca57016dd1dea04052b7bd0b33743cf8',
  'typical/screen': 'da591061f7e363921137e50010cddc2cca3643b5cff440f2dfe269b0a27f71d3',
  'typical/screen-units-us': 'e9f417d4aa551cfdc1764ea7fbb516bd8d22306c92c3b85cfedc86bebf2f7c53',
  'typical/plan': 'f28f9a82d6baef4b8eee3f542fe6b5f9d68a64c1827eaadba5e4fb33893c18c6',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': 'b8ef949be4a3a1c44d693e2079caa08d7086e9bd8c693c5888578248c8f61216',
  'tenYears/screen-units-us': '895d141e174ec66b49d931d1b4bdf675b830e7a2bb7a500d4b345cd6bf0e1509',
  'tenYears/plan': '2e6914ca12729c21e791eb459f71e81cf1993bf01989abf67a3f3756e9fe1bf5',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': '37e2eda7682e739799ada6286be4ca3a77a28e3fb729e84bb56d25204ea530d6',
  'tenYearsUS/screen-units-us': '5948db54f5009657b4a7f6b433af1cf19e8ec52d19c878e0fee5a4c3e6f4d641',
  'tenYearsUS/plan': '4be26c12e5e18df53d2c266cc949c7215f31f8f1bcf1da20a8e192225aeec839',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': '475bffa09e40152ac151f73e9558c47db1a83f1d0da2c2d369f1327fe3c76676',
  'editedTail/screen-units-us': '8d64988803b2aaed782877160078ba88727ec45285eef56c93eb0b21f8254430',
  'editedTail/plan': '10fc06402279e10acd383ff613bd0c43175bfa799332895621eef5e071bb7f60',
  'editedTail/bp-history': '25895f0bfd227a365b063b06ea77889cde764d46073cedac9cb0b90d97b070f7',
  'editedTail/statin-edit': 'cb32fab7fb7a26f618bb5ebd5ee1b7c5ce99ec8a2311e108687ae3c86d45cd78',
  'afterErase/screen': '3d76bb40302724bce9309a251a11b0b934f02e298d495cae8fd12bbf7094937f',
  'afterErase/screen-units-us': '8b7bd97c4c19273674586c459ffabdbebd76c683c612c0be9dcaab16426b400d',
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
