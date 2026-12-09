/**
 * US-77 AC10, the current test (2026-12-10 ruling): an edit of the current test is the person's word about their
 * current test. A written row that takes the current row's place becomes current wherever its month falls, and is
 * written as the form writes the fields that changed. Only a retract falls back to the newest row left. Synthetic
 * records only.
 */
import { describe, expect, it } from 'vitest';
import { saveRecordScreening } from './record-writes';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory, type ScreeningTest } from './screening-history';

const ctx = { deviceId: 'd', now: '2026-01-01T00:00:00.000Z' };
const T = (n: number) => new Date(Date.UTC(2026, 1, n, 10)).toISOString();
const NOW = new Date('2026-07-01T00:00:00.000Z');
const person = (): RoadmapFile => {
  const f = createEmptyFile(ctx);
  return { ...f, profile: { ...f.profile, sex: 'male', birthYear: 1965, birthMonth: 4, heightCm: 178 } };
};
const fit = (date: string, result: string | null = 'normal'): ScreeningTest => ({ screening: 'colorectal', method: 'fit_annual', date, result });
const colo = (date: string, result: string | null = 'normal'): ScreeningTest => ({ screening: 'colorectal', method: 'colonoscopy_10yr', date, result });
const active = (f: RoadmapFile) => f.screeningHistory.filter((r) => r.status === 'active' && r.screening === 'colorectal');
const rowAt = (f: RoadmapFile, method: string, date: string) => active(f).find((r) => r.method === method && r.date === date)!;
const plans = (f: RoadmapFile) => {
  const bare = { ...f, screeningHistory: [] };
  return { full: computePlan(bare, NOW).results.suggestions, record: computeRecordPlan(bare, NOW)?.suggestions };
};
const form = (f: RoadmapFile, pairs: string[][], at: string) => pairs.reduce((g, [k, v]) => saveRecordScreening(g, k, v, at), f);
/** The history write lands exactly where the form's own writes land: the same scalars and both plans. */
const asForm = (after: RoadmapFile, viaForm: RoadmapFile) => {
  expect(after.screenings).toEqual(viaForm.screenings);
  expect(plans(after)).toEqual(plans(viaForm));
};

describe('an edit of the current test makes the written row current (US-77 AC10)', () => {
  it('A: after a form date edit, correcting the shown test\'s result (null id) lands as the form\'s result edit', () => {
    let f = recordScreeningTest(person(), colo('2024-01'), T(1));
    f = saveRecordScreening(f, 'colorectal_last_date', '2021-05', T(2));
    asForm(correctScreeningTest(f, null, colo('2021-05', 'abnormal'), T(3)), saveRecordScreening(f, 'colorectal_result', 'abnormal', T(3)));
  });

  it('A: recording the same month and method with another result lands as the form\'s result edit', () => {
    let f = recordScreeningTest(person(), colo('2024-01'), T(1));
    f = saveRecordScreening(f, 'colorectal_last_date', '2021-05', T(2));
    asForm(recordScreeningTest(f, colo('2021-05', 'abnormal'), T(3)), saveRecordScreening(f, 'colorectal_result', 'abnormal', T(3)));
  });

  it('A, FIT: a newer row stays out of it', () => {
    let f = recordScreeningTest(person(), fit('2025-09'), T(1));
    f = saveRecordScreening(f, 'colorectal_last_date', '2024-05', T(2));
    asForm(correctScreeningTest(f, null, fit('2024-05', 'abnormal'), T(3)), saveRecordScreening(f, 'colorectal_result', 'abnormal', T(3)));
  });

  it('B: a month typo fixed on the current test keeps its completed follow-up, as the form\'s date edit does', () => {
    let f = recordScreeningTest(recordScreeningTest(person(), fit('2024-09'), T(1)), fit('2025-09', 'abnormal'), T(2));
    f = form(f, [['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2025-11'], ['colorectal_followup_interval_years', '3']], T(3));
    const after = correctScreeningTest(f, rowAt(f, 'fit_annual', '2025-09').id, fit('2023-09', 'abnormal'), T(4));
    asForm(after, saveRecordScreening(f, 'colorectal_last_date', '2023-09', T(4)));
    expect(after.screenings.colorectalFollowupStatus).toBe('completed');
  });

  it('a method-only correction of the current test lands as the form\'s method edit', () => {
    const f = recordScreeningTest(recordScreeningTest(person(), colo('2025-09'), T(1)), fit('2024-09'), T(2));
    const after = correctScreeningTest(f, rowAt(f, 'colonoscopy_10yr', '2025-09').id, fit('2025-09'), T(3));
    asForm(after, saveRecordScreening(f, 'colorectal_method', 'fit_annual', T(3)));
  });

  it('another row corrected onto the current slot becomes current, as the form\'s result edit', () => {
    let f = recordScreeningTest(recordScreeningTest(person(), colo('2024-01'), T(1)), fit('2023-03'), T(2));
    f = saveRecordScreening(f, 'colorectal_last_date', '2021-05', T(3));
    const after = correctScreeningTest(f, rowAt(f, 'fit_annual', '2023-03').id, colo('2021-05', 'abnormal'), T(4));
    asForm(after, saveRecordScreening(f, 'colorectal_result', 'abnormal', T(4)));
  });

  it('a new later test still writes its result, so the form\'s clears run (unchanged)', () => {
    let f = recordScreeningTest(person(), fit('2023-01', 'abnormal'), T(1));
    f = form(f, [['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2023-03']], T(2));
    asForm(recordScreeningTest(f, fit('2025-06', 'abnormal'), T(3)), form(f, [['colorectal_last_date', '2025-06'], ['colorectal_result', 'abnormal']], T(3)));
  });

  it('a retract of the current test falls back to the newest row left (unchanged)', () => {
    const f = recordScreeningTest(recordScreeningTest(person(), fit('2024-09', 'abnormal'), T(1)), fit('2025-09'), T(2));
    const after = retractScreeningTest(f, 'colorectal', rowAt(f, 'fit_annual', '2025-09').id, T(3));
    expect([after.screenings.colorectalMethod, after.screenings.colorectalLastDate, after.screenings.colorectalResult]).toEqual(['fit_annual', '2024-09', 'abnormal']);
  });

  it('after the form sets "Not yet started" with rows kept, an older test makes the newest row current: there is no current test, so the entry restarts it', () => {
    let f = recordScreeningTest(person(), fit('2025-09'), T(1));
    f = saveRecordScreening(f, 'colorectal_method', 'not_yet_started', T(2));
    const after = recordScreeningTest(f, fit('2019-03'), T(3));
    expect([after.screenings.colorectalMethod, after.screenings.colorectalLastDate]).toEqual(['fit_annual', '2025-09']);
  });
});

describe('the history covers only screenings whose test has a result; prostate records a discussion (US-77 AC10)', () => {
  it('prostate: "elected not to" with a kept date lists nothing, and every history call leaves the file as it was', () => {
    const f = form(person(), [['prostate_discussion', 'will_screen'], ['prostate_last_date', '2025-09'], ['prostate_discussion', 'elected_not_to']], T(1));
    expect(f.screenings.prostateLastDate).toBe('2025-09');
    expect(screeningHistory(f, 'prostate')).toEqual([]);
    const psa = { screening: 'prostate' as const, method: 'will_screen', date: '2025-10', result: null };
    expect(recordScreeningTest(f, psa, T(2))).toBe(f);
    expect(correctScreeningTest(f, null, psa, T(2))).toBe(f);
    expect(retractScreeningTest(f, 'prostate', null, T(2))).toBe(f);
  });
});

describe('a month after today is refused, as the engine\'s picker refuses it (US-77 AC10)', () => {
  it('record and correct leave the file as it was; recording twice is idempotent at the bound', () => {
    const f = recordScreeningTest(person(), fit('2025-09'), T(1));
    expect(recordScreeningTest(f, fit('2026-03'), T(1))).toBe(f); // T(1) is in Feb 2026
    expect(correctScreeningTest(f, rowAt(f, 'fit_annual', '2025-09').id, fit('2026-03'), T(1))).toBe(f);
    const atBound = recordScreeningTest(f, fit('2026-02'), T(1));
    expect(recordScreeningTest(atBound, fit('2026-02'), T(1))).toBe(atBound);
  });
});
