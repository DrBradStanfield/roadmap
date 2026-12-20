// US-25 AC58: the screen door's speed work changes no answer. Installed apps take this engine over
// the air and read today's exact shape, so each door this work touched is pinned, byte for byte,
// by the sha256 of its answer on synthetic records. The pins were generated at the base commit,
// before the change. The plan's `ms` is a clock reading, so it is set to 0 before hashing, and a
// new row's random id reads as "uuid".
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

/** A new row's id is random, so it reads as "uuid". */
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

/** Generated at the base commit, before the change (US-25 AC58). The screen pins were cut again for lead M22's
 *  optional additions (myData.alcoholAnswers, the alcohol question's choices and dismiss): with those three fields
 *  left out, every answer hashed to the earlier pins (checked 2026-12-13). Cut again for myData.planRows, an optional
 *  addition (US-62 AC60): with that field left out, every answer hashed to the pins before it (checked 2026-12-13).
 *  US-78: removing only empty medicationRecords and medicationDecisions from screen.movedRecord
 *  and statin-edit.record reproduced all 30 previous hashes. Cut again for plan.questions, an optional addition
 *  (US-77 AC32): with that field left out, every answer hashed to the pins before it (checked 2026-12-18).
 *  US-07 AC35: restoring just the old supplement blocks and multivitamin choice reproduced all 30 hashes.
 *  US-77 AC35: removing only foldSources from question cards reproduced all 30 hashes. US-77 AC46 and US-73 AC19:
 *  removing only myData.planRows.egfrOnPage and myData.supplements.layout reproduced all 30 hashes (checked 2026-12-20).
 *  US-73 AC23 and US-77 AC48: removing only myData.topicLabels and myData.planRows.listsPsa and offersPsa reproduced all 30 hashes
 *  (checked 2026-12-20). US-73 AC25: removing only each suggestion's caution reproduced all 30 hashes (checked 2026-12-21). The lipid diet's
 *  caution (US-73 AC25, 2026-12-21): removing only that card's caution reproduced all 30 hashes (checked 2026-12-21). */
const PINNED: Record<string, string> = {
  'empty/screen': 'a867f7aa317ac027b58ef6f465ff865621ff70c45b6b089e7b0fd9ea8250d01a',
  'empty/screen-units-us': '9a3be8d1709162ee879c4de3b5bacda7f0523c485652447dd025ba306faf0651',
  'empty/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'empty/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'empty/statin-edit': '249a4d470f0e6cee530cab31793020e1ca57016dd1dea04052b7bd0b33743cf8',
  'typical/screen': 'a488018b7709db69a063f17a8448971d7a1fae1f564d0738099c89905b940a13',
  'typical/screen-units-us': '593c3d88bfaad7d8313fe963d850fe34d084d0f1d4afd6aa7b466501d5024db5',
  'typical/plan': '6ef7925b1aa163ee62aa8b30ff3931e1a3180d56fbb3016503b311a8f640d954',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': '1554953df92c5c3dc2349eebd7f1f325567c7f21f95a65fd0025ec0d980d5924',
  'tenYears/screen-units-us': 'b6f09f2c6f90037858d0b34b3df47fd3825930475fa561ad28f56f67276a0ca1',
  'tenYears/plan': 'd4425bedf7ac3610a08b2ae4851bb593ea7362a3730ea28f7b673e5b4094c141',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': 'e05f4cf44ee854b9f45d7c6731d2760b41a5228b3aabe2a18ab2fbb2335ed9cd',
  'tenYearsUS/screen-units-us': 'a6b5674c1cb1f9b82e9ef8a601cc86e920c7c657f9d276e5cdf990d775ebbc8f',
  'tenYearsUS/plan': '8522e618a712bd72ddf8556afa32e7b50842a1d10c0b07fc5600a90850aba873',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': 'b3b6d41a27a71a170bd440371a6d41609ea7aa25ce8d0a7c076223ba2b95c130',
  'editedTail/screen-units-us': '28763b3280fee96e6c91a4e6ea1137e5340f66572fde280d8af1f06a52051ae7',
  'editedTail/plan': '5baf9bf9967ee076c95a04ec59fa1543afe795d0d84a7df839977c100f9b9772',
  'editedTail/bp-history': '25895f0bfd227a365b063b06ea77889cde764d46073cedac9cb0b90d97b070f7',
  'editedTail/statin-edit': 'cb32fab7fb7a26f618bb5ebd5ee1b7c5ce99ec8a2311e108687ae3c86d45cd78',
  'afterErase/screen': 'dd73d60daf5d3bfe4525418ca65a223a45823cde41c79e3036b860e7c5050b46',
  'afterErase/screen-units-us': 'df463a25774c7f41b79b258cb01ecd34a6e80962d48b32067fc53ab3e652889c',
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
