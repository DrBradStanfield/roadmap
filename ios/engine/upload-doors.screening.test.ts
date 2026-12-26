import { describe, expect, it } from 'vitest';
import { uploadSaveJson, uploadSavePlanJson, uploadStepJson, uploadViewJson } from './upload-doors.test-helpers';

const NOW = '2026-11-02T00:00:00.000Z';
const extraction = {
  classification: 'scan_result', reportDate: null, unrecognized: [], values: [], additionalValues: [],
  document: { classification: 'scan_result', title: 'Synthetic scan', documentDate: '2026-10-20', contentMarkdown: 'Synthetic', metadata: { screeningType: 'colorectal', scanType: 'colonoscopy' } },
};
const choices = { ticks: {}, testDay: null, previousDay: null, replace: {}, edits: {}, document: {} };
const state = (platform: string, ticked = false, document = {}) => JSON.stringify({
  phase: 'open', platform, run: 1, started: NOW, firstRead: NOW,
  files: [{ id: 'f', name: 'a.pdf', bytes: 1, hash: 'h', pages: { count: 1, truncated: false },
    status: { s: 'read', extraction, choices: { ...choices, document: ticked ? { screening: true } : document } } }],
});
const reason = (json: string) => JSON.parse(json).reason;

describe('US-13 AC6: the phone never holds a screening tick', () => {
  it('a screening change answers invalid-event at the step door', () => {
    const answer = uploadStepJson(state('phone'), JSON.stringify({ type: 'chose', id: 'f', now: NOW, change: { document: { screening: true } } }), '', 'phone');
    expect(reason(answer)).toBe('invalid-event');
    expect(reason(uploadStepJson(state('phone'), JSON.stringify({ type: 'chose', id: 'f', now: NOW, change: { document: { result: 'normal' } } }), '', 'phone'))).toBe('invalid-event');
  });

  it('a state holding a screening tick or a result is refused by the step, view, plan and save doors, on either platform', async () => {
    for (const platform of ['phone', 'web']) {
      const saving = JSON.stringify({ ...JSON.parse(state(platform, false, { result: 'normal' })), phase: 'saving', attempt: 1 });
      expect([uploadStepJson(saving, JSON.stringify({ type: 'stop' }), '', 'phone'), uploadViewJson(saving, '', NOW, false, 'phone'), uploadSavePlanJson(saving, '', NOW, false, 'phone'), await uploadSaveJson(saving, '', '', NOW, 'phone', '{}', () => null)].map(reason)).toEqual(Array(4).fill('invalid-state'));
      expect(reason(uploadStepJson(state(platform, true), JSON.stringify({ type: 'stop' }), '', 'phone'))).toBe('invalid-state');
      expect(reason(uploadViewJson(state(platform, true), '', NOW, false, 'phone'))).toBe('invalid-state');
      expect(reason(uploadSavePlanJson(state(platform, true), '', NOW, false, 'phone'))).toBe('invalid-state');
      const out = await uploadSaveJson(JSON.stringify({ ...JSON.parse(state(platform, true)), phase: 'saving', attempt: 1 }), '', '', NOW, 'phone', '{}', () => null);
      expect(reason(out)).toBe('invalid-state');
    }
  });

  it('a phone letter with a screening type saves with no screening date', async () => {
    const out = JSON.parse(await uploadSaveJson(JSON.stringify({ ...JSON.parse(state('phone')), phase: 'saving', attempt: 1 }), '', '', NOW, 'phone', '{}', () => null));
    expect(out.ok).toBe(true);
    for (const key of ['colorectalLastDate', 'colorectalMethod', 'colorectalResult']) expect(JSON.parse(out.record).screenings[key]).toBeUndefined();
    expect(out.outcome.screenings).toBeUndefined();
  });
});

it('US-13 AC30: installed phones get byte-identical review, plan and Save answers with a printed FIT', async () => {
  const phone = JSON.parse(state('phone'));
  const lab = { ...extraction, classification: 'lab_report', document: null };
  const run = async (cells: object) => {
    phone.files[0].status.extraction = { ...lab, ...cells };
    const open = JSON.stringify(phone), saving = JSON.stringify({ ...phone, phase: 'saving', attempt: 1 });
    return [uploadViewJson(open, '', NOW, false, 'phone'), uploadSavePlanJson(open, '', NOW, false, 'phone'),
      await uploadSaveJson(saving, '', '', NOW, 'phone', '{}', () => null)];
  };
  const baseline = await run({});
  expect(JSON.parse(baseline[0]).save.enabled).toBe(false);
  expect(JSON.parse(baseline[1]).counts.values).toBe(0);
  expect(JSON.parse(baseline[2]).ok).toBe(true);
  expect(await run({ stoolTests: [{ name: 'FIT', result: 'Positive', day: '2026-10-02', previous: false }] })).toEqual(baseline);
});
