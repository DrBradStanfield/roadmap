// US-25 AC58: the screen door's speed work changes no answer. Installed apps take this engine over
// the air and read today's exact shape, so each door this work touched is pinned, byte for byte,
// by the sha256 of its answer on synthetic records. The pins were generated at the base commit,
// before the change. The plan's `ms` is a clock reading, so it is set to 0 before hashing, and a
// new row's random id reads as "uuid".
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as planInputsModule from '../../packages/health-core/src/plan-inputs';
import { buildErasedFile } from '../../packages/health-core/src/erase';
import { applyEditJson, historyJson, planJson, screenJson } from './entry';
import { readRecord } from './my-data';

vi.mock('../../packages/health-core/src/plan-inputs', async (original) => {
  const real = await original<typeof planInputsModule>();
  return { ...real, derivePlanInputs: vi.fn(real.derivePlanInputs) };
});
const derivePlanInputs = vi.mocked(planInputsModule.derivePlanInputs);

const NOW = '2026-10-21T08:00:00.000Z';
const DEVICE = 'golden_device';
const sample = JSON.parse(readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8'));

type Row = Record<string, unknown>;
const row = (id: string, metricType: string, value: number, day: string, createdAt: string, extra: Row = {}): Row => ({
  id, metricType, value, recordedAt: day, createdAt, source: 'manual', status: 'active', correctsId: null, externalId: null, ...extra,
});
const dayAt = (index: number) => new Date(Date.UTC(2026, 9, 20) - index * 86_400_000).toISOString().slice(0, 10);

/** Daily weight and paired blood pressure for `days` days back from 20 Oct 2026, a waist each week. */
function daily(days: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < days; i++) {
    const day = dayAt(i);
    const at = `${day}T07:00:00.000Z`;
    rows.push(row(`w-${i}`, 'weight', 70 + (i % 9) * 0.3, day, at));
    rows.push(row(`s-${i}`, 'systolic_bp', 115 + (i % 13), day, at));
    rows.push(row(`d-${i}`, 'diastolic_bp', 72 + (i % 7), day, at));
    if (i % 7 === 0) rows.push(row(`waist-${i}`, 'waist', 80 + (i % 5), day, at));
  }
  return rows;
}

/** The newest days' blood pressure as edits leave it: a one-half correction, a write merge set
 *  aside, a later write on the same day, and a newer day holding one half only. */
function pressureEdits(): Row[] {
  const [d0, d1, d2, d3] = [0, 1, 2, 3].map(dayAt);
  return [
    // d0: systolic only, so the newest complete reading is an older day.
    row('half-s', 'systolic_bp', 131, d0, `${d0}T07:00:00.000Z`),
    // d1: a pair, then its systolic corrected alone.
    row('p1-s', 'systolic_bp', 140, d1, `${d1}T07:00:00.000Z`, { status: 'entered-in-error' }),
    row('p1-d', 'diastolic_bp', 88, d1, `${d1}T07:00:00.000Z`),
    row('p1-s2', 'systolic_bp', 128, d1, `${d1}T09:00:00.000Z`, { correctsId: 'p1-s' }),
    // d2: a pair, and a diastolic merge set aside (no correction names it).
    row('p2-s', 'systolic_bp', 122, d2, `${d2}T07:00:00.000Z`),
    row('p2-d', 'diastolic_bp', 79, d2, `${d2}T07:00:00.000Z`),
    row('p2-lost', 'diastolic_bp', 95, d2, `${d2}T07:00:02.000Z`, { status: 'entered-in-error' }),
    // d3: two writes a minute apart, the second correcting both halves.
    row('p3-s', 'systolic_bp', 150, d3, `${d3}T07:00:00.000Z`, { status: 'entered-in-error' }),
    row('p3-d', 'diastolic_bp', 92, d3, `${d3}T07:00:00.000Z`, { status: 'entered-in-error' }),
    row('p3-s2', 'systolic_bp', 126, d3, `${d3}T07:01:00.000Z`, { correctsId: 'p3-s' }),
    row('p3-d2', 'diastolic_bp', 81, d3, `${d3}T07:01:00.000Z`, { correctsId: 'p3-d' }),
  ];
}

const withRows = (measurements: Row[], profile: Row = {}) => ({ ...sample, profile: { ...sample.profile, ...profile }, measurements: [...sample.measurements, ...measurements] });
const tenYears = withRows(daily(3650));
const tenYearsUS = withRows(daily(3650), { unitSystem: 'conventional' });
const tenYearsRead = readRecord(JSON.stringify(tenYears), NOW, DEVICE);
const erased = buildErasedFile({ stored: tenYearsRead, own: tenYearsRead, device: null, ctx: { deviceId: DEVICE, now: NOW } });
const editedTail = withRows([...daily(400).filter((r) => !/^[sd]-[0-3]$/.test(String(r.id))), ...pressureEdits()]);

const RECORDS: Record<string, unknown> = {
  empty: { ...sample, profile: { updatedAt: sample.profile.updatedAt, lamport: 1 }, measurements: [], medications: [], screenings: [], labValues: [], supplements: [] },
  typical: sample,
  tenYears,
  tenYearsUS,
  editedTail,
  afterErase: erased,
};
const UNITS = '{"hba1c":"conventional","ldl":"conventional","weight":"conventional"}';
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
 *  and statin-edit.record reproduced all 30 previous hashes. */
const PINNED: Record<string, string> = {
  'empty/screen': 'c1c00523de703c53a562b198b0d94cfa58f18fd1a7ad6f108105b1f51fc60d65',
  'empty/screen-units-us': '57bc53e56ed1a751ea72ec18ee654a1e434b412a1d23d17afb6d23cf4d21f54a',
  'empty/plan': '9533949051ff52939d9378502edfd66308cb6e62579f0b73c7d7a0ed8ddc8a23',
  'empty/bp-history': 'c2f2fbf5e5b5e296d087b65be3e72b6eb6e374ccf416fc53a6557c1015697ad9',
  'empty/statin-edit': '249a4d470f0e6cee530cab31793020e1ca57016dd1dea04052b7bd0b33743cf8',
  'typical/screen': 'f98301d4112563d4019301f5c0413fe8d27b50f389f33049baae786f13e33b3b',
  'typical/screen-units-us': '59d36ff09a77941046a1e75d44920b02db140bc2bfc4326b5722a2aded7c3a5e',
  'typical/plan': '5f6d73368d6ec7ea3d2055bd3c498216150ef406eb15c4fff8008e6eb548f99b',
  'typical/bp-history': '2d043b4692e5b5068a1126fbc81a6dca848403d17200e32b4923c089b241a675',
  'typical/statin-edit': '9942493f71da23a20a620d985c4b5c27879c1b37f04990aa1590e9667585b0d7',
  'tenYears/screen': '596e49d46995feaa2fc8796171c133a14853cc5d9a9ce6213aaf1add83bd0c15',
  'tenYears/screen-units-us': '6cd35b6ff157a9f7e8990fed8cc2d1d658158abb01227e7bdd59be3457e70623',
  'tenYears/plan': '5e30c52dd21b21ed48217faab0cfc408a20c89fb918a323b3b1b3f600fc8a9ce',
  'tenYears/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYears/statin-edit': '73c36360ecbf1cdaacfbd9caae967c3a68cf5baa097bf7c79ab527708e3ece0d',
  'tenYearsUS/screen': '521dc8975749bee5a689deedfdbb1dc8308f2944ae6f81f14d83cb82aacfc812',
  'tenYearsUS/screen-units-us': 'd6acf7b7501818d3ba17431ccf48ae58c87c6b47c2676bcfaaec785cb7ad6e28',
  'tenYearsUS/plan': '780a77419f23aceed0158ddbcd184ae58acdaa9018e9a3673cf67bec70b859a9',
  'tenYearsUS/bp-history': '752cdb785c0ae345ea46c852ed0908144aee48f9dbdcedc0182e9066f6eebc76',
  'tenYearsUS/statin-edit': 'a7f29304c6ef19cb3cdfe7d7a47b1f2933d85c2f6b7e55ae8c62ad52e12d88f3',
  'editedTail/screen': '231bfe65efd0a0db7c9aeeb38ac1edd038ee0689acad303b20b196bdad6d9956',
  'editedTail/screen-units-us': 'a37a912b5e72ef39d60e287e4719ec3e58cfc86406f096661d5793753ffb6986',
  'editedTail/plan': '205767b425eccbad4a34e92260c7f3218079f501a1b13300465b1fe3c228d3f3',
  'editedTail/bp-history': '25895f0bfd227a365b063b06ea77889cde764d46073cedac9cb0b90d97b070f7',
  'editedTail/statin-edit': 'cb32fab7fb7a26f618bb5ebd5ee1b7c5ce99ec8a2311e108687ae3c86d45cd78',
  'afterErase/screen': '12052d97eff481ae6a6f1cca05a142f62daaf19094a6c7a091d5307d597bf7e4',
  'afterErase/screen-units-us': '9e18634c7c2b4fc92d443f3411e9c110790c91236766e218cf65e5f038abfcd5',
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
