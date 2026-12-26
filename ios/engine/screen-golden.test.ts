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
  'typical/screen': 'c446e9599db74fb8e7d5bbd23918df133aa8f1691ea135c763e1a5d4a31c1fa1',
  'typical/screen-units-us': '06b5e615dd1c82a9cea5e4afcbf0d03d00983626c3c14f0745eaa0a73bdd00a5',
  'typical/plan': '38c0936ea6c47342b09046a0e7a43e845333507a897590af20b63fba09951822',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': 'c56de6aacf45e1b7d5b529934034d0009d1e49534f67f4a30b73448fdbc14f13',
  'tenYears/screen-units-us': 'a6ec5ed3dd33bb4a8bdb0b337a2741e0729b912b2891940c8c5952f77c04abb0',
  'tenYears/plan': 'b6eed9d5f38ae5bf6633952d5f07dbac632ab026a65bff03233457a14b4dce88',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': '5daf57c47b3603efa3e44e5531cbc19723cdf39888c10951781c9e9a9ba008f8',
  'tenYearsUS/screen-units-us': '86f531966d2e68970c2f7cccc30aab2aa9a65d02422ecff2e269fa8c307d836e',
  'tenYearsUS/plan': 'a797a5b15a9f2ac7b61310b438dbf48b7b54283b3e12e10f943377b550bd56ae',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': '959511815f374d7a64eeac2d9c8a570ff1c5608a764b726aaffc470e59bfd27a',
  'editedTail/screen-units-us': '070cc5c5696bb0ac7b87d765c0c3a0d726e7621dab6aa304733d1fabc282e6b1',
  'editedTail/plan': '2ac0b1e24622ad0383b6f40f9bfdc4297bfcbcc24d25f0d93b1ea5cae1a1427c',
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
