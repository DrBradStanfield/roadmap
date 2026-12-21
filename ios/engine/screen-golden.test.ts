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
 *  (checked 2026-12-20). US-73 AC25: removing only each suggestion's caution reproduced all 30 hashes (checked 2026-12-21).
 *  US-80: removing only myData.supplements.list and the nine new supplement choices, and giving the US overlay's
 *  multivitamin and TMG cards their earlier text and references, reproduced all 30 hashes (checked 2026-12-21).
 *  US-80 phase 2: plan.usProducts is no longer sent, and the topics are built from the plain sections; only the four
 *  plans with a US storefront (screen-units-us) moved, the other 26 hashes held (checked 2026-12-21). Merged with main's
 *  removal of each suggestion's caution (US-73 AC25 retired): every answer equals this branch's earlier answer with
 *  only `caution` taken out, and differs from main's only in myData.supplements (choices, list) and the US plan's
 *  supplement cards, usProduct, ownershipLine and usProducts (checked 2026-12-21). US-80 AC18 to AC22: the
 *  version 9 Powder words, each product's image and safety, the drink's warning moved from its lines to its safety:
 *  only myData.supplements.list's product fields moved, on the four screen-units-us answers (checked 2026-12-21). US-80 AC27:
 *  putting back only the drink link's UTM tag reproduced the four earlier screen-units-us hashes (checked 2026-12-21). */
const PINNED: Record<string, string> = {
  'empty/screen': '089eacc0800e07edc3bda70c6beaaa9b21bae07e656f87cbcc985dfb1100e935',
  'empty/screen-units-us': '7f57d2b6ddfbc8ec31f2e2616aba0490df4685c5dd9c649e6e7ca78d3213cb51',
  'empty/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'empty/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'empty/statin-edit': '249a4d470f0e6cee530cab31793020e1ca57016dd1dea04052b7bd0b33743cf8',
  'typical/screen': '01c5007a53ddd477e49230eed4814b0a7b2096a21a849207d2fd15a7a213c098',
  'typical/screen-units-us': '1c3db48371845e914535af6fae9bd5f98d3c59f94ce6cc01b383d3972fc94ccb',
  'typical/plan': '3665648117e1a89f24fd7a4ca2fad583d012b2cc7ec5beefa7f5c37c84bc0013',
  'typical/bp-history': 'c57d2dcfc0b153aa6eaf4bd614444d15d4e584d28c01acabf516135c3a3a6946',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': '907bf1fe68126cb45736067ccaa3f83271daf5748ee0e400e3232fa3b3c8057f',
  'tenYears/screen-units-us': 'c825adcf713bc098f127bbbac5753ddfe006fb4fad10d701eae797b726b00796',
  'tenYears/plan': '842732f8013e4b338ce8f5bd7bdafc8f1eaf6c8cf7f261689fee44bafc57f7a0',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': '9ac225c933b8a4f4999f6bbeab81aef12e9724ed2af036774fa9202fa200e820',
  'tenYearsUS/screen-units-us': '51d7df71de2ef186e0817d70c279e0081b6cb8e80ff2566e79b0269c1cac3d39',
  'tenYearsUS/plan': '50570ae06b92a52a3f94380cb08177a54b28260d9fa66a318be5e3bf86bbf6b1',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': 'd32127460674fd1e1d626e75f070397509ca9a9f27cb08c32716968a46abe84f',
  'editedTail/screen-units-us': '9edb9005c7c536ca42f5c309c27a35fc29783b00cbe10f8fa5a26a6e3a9fac89',
  'editedTail/plan': '9aa7d18f05e9a6bb535359bacac784052844b0eb0b84fa23c286bcfb6633da86',
  'editedTail/bp-history': '25895f0bfd227a365b063b06ea77889cde764d46073cedac9cb0b90d97b070f7',
  'editedTail/statin-edit': 'cb32fab7fb7a26f618bb5ebd5ee1b7c5ce99ec8a2311e108687ae3c86d45cd78',
  'afterErase/screen': '39fedadcf88fabb789b6127574b0c755c46755dd71030df740d3c07f100ab4a2',
  'afterErase/screen-units-us': '82b16b31912d840cf4c07dd2081f6cc3f2153e6a4b056ea92424ae900fd7330c',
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
