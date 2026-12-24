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
  'empty/screen': '075adb201da319dfc923ad8f87894cd38238593dad2cd73f2c1e8feef5b83f3e',
  'empty/screen-units-us': '9d20d4c8c0cb97218ebcddb439026abe0d37a417e3ef03101f072ef2b3e904e4',
  'empty/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'empty/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'empty/statin-edit': '249a4d470f0e6cee530cab31793020e1ca57016dd1dea04052b7bd0b33743cf8',
  'typical/screen': '7013910de527d1aa0fd0effe166d97a3a59245ef8c78606b4b41fb219e9b0cfa',
  'typical/screen-units-us': 'b768eab18d5eff6a8ec38d012bdf8ea6fdc654223ca9aaf90017e566d0b6b6a6',
  'typical/plan': '3d5aceeda77140ee5706bfbe9d24593969913d39981ff0529fa57d72c23df1c5',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': 'ec177d490ec7d004fc9f146b4206b22f5a761d62ce09706727f5ce455fed3478',
  'tenYears/screen-units-us': 'dc043e2c505265496bc9f933606de2e0c267eaade9ee4f3b4eb70f1c51c023cc',
  'tenYears/plan': '9c0d7f6273fe3f3830484cefa1f39e085cd4fb357672e855de34d43db732ca36',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': 'ee5765d62c2142d158ca429febd76be66852040c67410362cc1de7b08b0bbb1a',
  'tenYearsUS/screen-units-us': 'acd275362314f4a52c49bec7aba80d87f15c33216b698bf26a6d59172889514d',
  'tenYearsUS/plan': '2b2bbe4a30247eac4a499209bdcbd216361617d47c1c66e50a871e65143efb63',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': 'f6f314415d4dd00318050f0b18da214c581eb97bf4df4e12307a701d71c47644',
  'editedTail/screen-units-us': '3b8eecd8cb07207483a758b5c29123e10f742c2925f2ed34c311b233159b1cd0',
  'editedTail/plan': 'fdab60254c4342055e1ea717e9b45833862f55ae2a8565d8c5b5bdda00c2f188',
  'editedTail/bp-history': '25895f0bfd227a365b063b06ea77889cde764d46073cedac9cb0b90d97b070f7',
  'editedTail/statin-edit': 'cb32fab7fb7a26f618bb5ebd5ee1b7c5ce99ec8a2311e108687ae3c86d45cd78',
  'afterErase/screen': 'a9fa4e05e30aba2adf825ff7cb723569eb7fcfb05974d8eb821c7886924c3987',
  'afterErase/screen-units-us': 'f15ec69f3d20578a6ce7db4090f7e69a3b42d2dedc205e51954afd0cf5ad1687',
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
