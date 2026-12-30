/**
 * US-77 AC10, edits (2026-12-10 ruling, round 5): an edit writes only the keys the person changed, judged against
 * what they were shown before the edit, in the form's order (method, month, result; a cleared result writes ''). The
 * corrected row carries what the scalars then show. A new test still writes method and month where they differ and
 * its result always. Each case is compared with the form's own writes (saveRecordScreening) and both plans.
 * Synthetic records only.
 */
import { describe, expect, it } from 'vitest';
import { saveRecordScreening } from './record-writes';
import { createEmptyFile, type RoadmapFile, type ScreeningTestId } from './roadmap-file';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { setScreening } from './state-edits';
import { screeningFieldName } from './file-inputs';
import { followupTrigger, ruleOf } from './screening-rules';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory, type ScreeningTest } from './screening-history';

const ctx = { deviceId: 'd', now: '2026-01-01T00:00:00.000Z' };
const T = (n: number) => new Date(Date.UTC(2026, 1, n, 10)).toISOString();
const NOW = new Date('2026-07-01T00:00:00.000Z');
/** A woman of 66 who used to smoke 30 pack-years: every screening that keeps history takes her. */
const woman = (): RoadmapFile => {
  const f = createEmptyFile(ctx);
  const g = { ...f, profile: { ...f.profile, sex: 'female' as const, birthYear: 1960, birthMonth: 4, heightCm: 165 } };
  return form(g, [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']], ctx.now);
};
const form = (f: RoadmapFile, pairs: string[][], at: string) => pairs.reduce((g, [k, v]) => saveRecordScreening(g, k, v, at), f);
const plans = (f: RoadmapFile) => {
  const bare = { ...f, screeningHistory: [] };
  return { full: computePlan(bare, NOW).results.suggestions, record: computeRecordPlan(bare, NOW)?.suggestions };
};
const asForm = (after: RoadmapFile, viaForm: RoadmapFile) => {
  expect(after.screenings).toEqual(viaForm.screenings);
  expect(plans(after)).toEqual(plans(viaForm));
};
const active = (f: RoadmapFile, s: ScreeningTestId) => f.screeningHistory.filter((r) => r.status === 'active' && r.screening === s);
const fit = (date: string, result: string | null = 'normal'): ScreeningTest => ({ screening: 'colorectal', method: 'fit_annual', date, result });

type Shown = { method: string; date: string; result: string | null };
/** The form, writing only the keys that differ from what the person was shown, in its order. */
function changedKeys(f: RoadmapFile, s: ScreeningTestId, before: Shown, wanted: Shown, at: string): RoadmapFile {
  const r = ruleOf(s);
  const pairs: string[][] = [];
  if (wanted.method !== before.method) pairs.push([r.choice.key, wanted.method]);
  if (wanted.date !== before.date) pairs.push([r.dateKey!, wanted.date]);
  if (wanted.result !== before.result) pairs.push([r.result!.key, wanted.result ?? '']);
  return form(f, pairs, at);
}
/** The form writing a new test: method and month where they differ from the scalars, then the result always. */
function newTest(f: RoadmapFile, s: ScreeningTestId, current: Shown, wanted: Shown, at: string): RoadmapFile {
  const r = ruleOf(s);
  const pairs: string[][] = [];
  if (wanted.method !== current.method) pairs.push([r.choice.key, wanted.method]);
  if (wanted.date !== current.date) pairs.push([r.dateKey!, wanted.date]);
  pairs.push([r.result!.key, wanted.result ?? '']);
  return form(f, pairs, at);
}

describe('an edit writes only what the person changed, judged against what they were shown (US-77 AC10)', () => {
  it('F1(a): fixing the month back under a later upload keeps the abnormal result and its follow-up, as the form\'s date edit does', () => {
    let f = recordScreeningTest(woman(), fit('2024-01', 'abnormal'), T(1));
    f = form(f, [['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2024-03']], T(2));
    f = setScreening(f, 'colorectal_last_date', '2025-10-03', T(3));
    const shown = screeningHistory(f, 'colorectal').find((e) => e.date === '2025-10')!;
    expect(shown).toMatchObject({ id: null, result: null });
    const after = correctScreeningTest(f, shown.id, fit('2024-01', shown.result), T(4));
    asForm(after, saveRecordScreening(f, 'colorectal_last_date', '2024-01', T(4)));
    expect(after.screenings).toMatchObject({ colorectalResult: 'abnormal', colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2024-03' });
    expect(active(after, 'colorectal').find((r) => r.date === '2024-01')?.result).toBe('abnormal');
  });

  it('F1(b): clearing the result while moving the month clears the follow-up, as the form does', () => {
    let f = recordScreeningTest(woman(), fit('2023-01', 'abnormal'), T(1));
    f = form(f, [['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2023-03'], ['colorectal_followup_interval_years', '3']], T(2));
    const row = active(f, 'colorectal').find((r) => r.date === '2023-01')!;
    const after = correctScreeningTest(f, row.id, fit('2025-06', null), T(3));
    asForm(after, form(f, [['colorectal_last_date', '2025-06'], ['colorectal_result', '']], T(3)));
    expect(after.screenings.colorectalFollowupStatus || null).toBeNull();
  });
});

const SCREENINGS: ScreeningTestId[] = ['colorectal', 'breast', 'cervical', 'lung', 'dexa'];
const methodsOf = (s: ScreeningTestId) => (ruleOf(s).choice.options as ReadonlyArray<{ value: string; months?: number }>).filter((o) => o.months !== undefined).map((o) => o.value);
const opening = (s: ScreeningTestId) => followupTrigger(ruleOf(s))!;
/** A result that does not open the follow-up. */
const plain = (s: ScreeningTestId) => (s === 'dexa' ? 'normal' : 'normal');

/** The current test, recorded through the history, with its follow-up completed where it opened one. */
function withCurrent(s: ScreeningTestId, t: Shown): RoadmapFile {
  let f = recordScreeningTest(woman(), { screening: s, ...t }, T(1));
  if (t.result === opening(s)) f = form(f, [[`${s}_followup_status`, 'completed'], [`${s}_followup_date`, '2024-03']], T(2));
  return f;
}

describe.each(SCREENINGS)('%s: every edit kind of the current test writes the form\'s changed keys only (US-77 AC10)', (s) => {
  const [m0, m1] = methodsOf(s);
  const abnormal: Shown = { method: m0, date: '2024-01', result: opening(s) };
  const normal: Shown = { method: m0, date: '2024-01', result: plain(s) };
  const cases: Array<[string, Shown, Shown]> = [
    ['month later, past the follow-up', abnormal, { ...abnormal, date: '2025-10' }],
    ['month earlier', abnormal, { ...abnormal, date: '2022-05' }],
    ...(m1 ? [['method only', abnormal, { ...abnormal, method: m1 }] as [string, Shown, Shown]] : []),
    ['result abnormal to normal', abnormal, { ...abnormal, result: plain(s) }],
    ['result normal to abnormal', normal, { ...normal, result: opening(s) }],
    ['result to none', abnormal, { ...abnormal, result: null }],
    ['all three', abnormal, { method: m1 ?? m0, date: '2025-02', result: plain(s) }],
  ];
  it.each(cases)('%s', (_name, before, wanted) => {
    const f = withCurrent(s, before);
    const row = active(f, s)[0];
    const after = correctScreeningTest(f, row.id, { screening: s, ...wanted }, T(3));
    asForm(after, changedKeys(f, s, before, wanted, T(3)));
  });
});

describe.each(SCREENINGS)('%s: an edit of a non-current row leaves the scalars, unless it makes a new test (US-77 AC10)', (s) => {
  const [m0, m1] = methodsOf(s);
  const current: Shown = { method: m0, date: '2025-06', result: plain(s) };
  const older: Shown = { method: m0, date: '2023-02', result: opening(s) };
  const cases: Array<[string, Shown, 'stays' | 'new']> = [
    ['to an older month', { ...older, date: '2022-01' }, 'stays'],
    ['result only', { ...older, result: plain(s) }, 'stays'],
    ['result to none', { ...older, result: null }, 'stays'],
    ...(m1 ? [['method only', { ...older, method: m1 }, 'stays'] as [string, Shown, 'stays' | 'new']] : []),
    ['to a later month: a new test', { ...older, date: '2026-01' }, 'new'],
    ...(m1 ? [['to the current month by another method: a new test', { ...older, method: m1, date: '2025-06' }, 'new'] as [string, Shown, 'stays' | 'new']] : []),
  ];
  it.each(cases)('%s', (_name, wanted, kind) => {
    const f = recordScreeningTest(recordScreeningTest(woman(), { screening: s, ...older }, T(1)), { screening: s, ...current }, T(2));
    const row = active(f, s).find((r) => r.date === older.date)!;
    const after = correctScreeningTest(f, row.id, { screening: s, ...wanted }, T(3));
    if (kind === 'stays') expect(after.screenings).toEqual(f.screenings);
    else asForm(after, newTest(f, s, current, wanted, T(3)));
  });
});

describe('the list marks the current test, the one the plan uses (US-77 AC10)', () => {
  it('a year typo fixed to an older month than another listed test: the edited test stays current and is marked so', () => {
    let f = recordScreeningTest(woman(), { screening: 'colorectal', method: 'colonoscopy_10yr', date: '2021-06', result: 'normal' }, T(1));
    f = recordScreeningTest(f, fit('2025-09'), T(2));
    const row = active(f, 'colorectal').find((r) => r.date === '2025-09')!;
    const after = correctScreeningTest(f, row.id, fit('2019-03'), T(3));
    expect([after.screenings.colorectalMethod, after.screenings.colorectalLastDate]).toEqual(['fit_annual', '2019-03']);
    expect(screeningHistory(after, 'colorectal').map((e) => [e.date, e.method, e.current])).toEqual([
      ['2021-06', 'colonoscopy_10yr', false],
      ['2019-03', 'fit_annual', true],
    ]);
  });

  it('marks exactly one entry when the scalars hold a test, none when they hold none', () => {
    const f = recordScreeningTest(recordScreeningTest(woman(), fit('2024-09'), T(1)), fit('2025-09'), T(2));
    expect(screeningHistory(f, 'colorectal').filter((e) => e.current).map((e) => e.date)).toEqual(['2025-09']);
    const none = saveRecordScreening(f, 'colorectal_method', 'not_yet_started', T(3));
    expect(screeningHistory(none, 'colorectal').filter((e) => e.current)).toEqual([]);
  });
});

describe('a re-save of what the sheet now shows is a no-op (US-77 AC10)', () => {
  it('after a month moved past the follow-up, the row shows no result; re-saving that changes nothing, re-sending the old payload is a new edit', () => {
    let f = recordScreeningTest(woman(), fit('2023-01', 'abnormal'), T(1));
    f = form(f, [['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2023-03']], T(2));
    const row = active(f, 'colorectal').find((r) => r.date === '2023-01')!;
    const moved = correctScreeningTest(f, row.id, fit('2025-06', 'abnormal'), T(3));
    const minted = active(moved, 'colorectal').find((r) => r.date === '2025-06')!;
    expect(minted.result).toBeNull(); // the form now shows the result blank: the month is past the follow-up
    // The app sends what it shows: that re-save writes nothing.
    expect(correctScreeningTest(moved, minted.id, fit('2025-06', null), T(4))).toBe(moved);
    // The first payload sent again is the person setting the result: the form's result edit, its clears included.
    const again = correctScreeningTest(moved, minted.id, fit('2025-06', 'abnormal'), T(4));
    expect(again).not.toBe(moved);
    expect(again.screenings).toEqual(saveRecordScreening(moved, 'colorectal_result', 'abnormal', T(4)).screenings);
  });
});

describe('a non-current row moved onto the current test\'s slot is judged against its own values (US-77 AC10)', () => {
  it.each([
    ['colorectal', 'fit_annual', 'normal', 'abnormal'],
    ['dexa', 'dexa_scan', 'normal', 'osteoporosis'],
  ] as const)('%s: a month-only fix onto the current month keeps the current result and its follow-up', (s, method, older, current) => {
    let f = recordScreeningTest(woman(), { screening: s, method, date: '2021-06', result: older }, T(1));
    f = recordScreeningTest(f, { screening: s, method, date: '2023-09', result: current }, T(2));
    f = form(f, [[`${s}_followup_status`, 'completed'], [`${s}_followup_date`, '2023-11']], T(3));
    const row = active(f, s).find((r) => r.date === '2021-06')!;
    const after = correctScreeningTest(f, row.id, { screening: s, method, date: '2023-09', result: older }, T(4));
    expect(after.screenings).toEqual(f.screenings);
    expect(plans(after)).toEqual(plans(f));
    expect(active(after, s).map((r) => [r.date, r.result])).toEqual([['2023-09', current]]);
  });

  it('a result the person changed as well is written as the form writes it', () => {
    let f = recordScreeningTest(woman(), fit('2021-06', 'normal'), T(1));
    f = recordScreeningTest(f, fit('2023-09', 'abnormal'), T(2));
    const row = active(f, 'colorectal').find((r) => r.date === '2021-06')!;
    const after = correctScreeningTest(f, row.id, fit('2023-09', 'abnormal'), T(3));
    asForm(after, saveRecordScreening(f, 'colorectal_result', 'abnormal', T(3)));
  });

  // US-77 AC10: an upload can store the day; the test is its month, so a fix onto that month leaves the day unwritten.
  it.each([
    ['colorectal', 'fit_annual'],
    ['dexa', 'dexa_scan'],
  ] as const)('%s: a fix onto the current month keeps the stored day and its stamp', (s, method) => {
    const A = (n: number) => new Date(Date.UTC(2026, 3, n, 10)).toISOString();
    const key = ruleOf(s).dateKey!;
    let f = recordScreeningTest(woman(), { screening: s, method, date: '2025-03', result: 'normal' }, A(1));
    f = setScreening(f, key, '2026-03-15', A(2));
    f = recordScreeningTest(f, { screening: s, method, date: '2026-03', result: 'normal' }, A(3));
    const field = screeningFieldName(key);
    expect(f.screenings[field]).toBe('2026-03-15');
    const row = active(f, s).find((r) => r.date === '2025-03')!;
    const after = correctScreeningTest(f, row.id, { screening: s, method, date: '2026-03', result: 'normal' }, A(4));
    expect(after.screenings[field]).toBe('2026-03-15');
    expect(after.screenings.fieldStamps?.[field]).toEqual(f.screenings.fieldStamps?.[field]);
    expect(active(after, s).map((r) => r.date)).toEqual(['2026-03']);
  });

  // US-77 AC10: an upload stores only the date; recording that month names the test behind it, so the day stays. A
  // stored "not yet started" names no test either.
  it.each([
    ['colorectal', 'fit_annual', ''],
    ['dexa', 'dexa_scan', ''],
    ['colorectal', 'fit_annual', 'not_yet_started'],
    ['dexa', 'dexa_scan', 'not_yet_started'],
  ] as const)('%s: recording the month of an uploaded day with no test method stored (%s, "%s") keeps the day and its stamp', (s, method, stored) => {
    const A = (n: number) => new Date(Date.UTC(2026, 3, n, 10)).toISOString();
    const r = ruleOf(s), field = screeningFieldName(r.dateKey!);
    const f = setScreening(stored ? saveRecordScreening(woman(), r.choice.key, stored, A(1)) : woman(), r.dateKey!, '2026-03-15', A(2));
    expect([f.screenings[field], f.screenings[screeningFieldName(r.choice.key)] ?? '']).toEqual(['2026-03-15', stored]);
    const after = recordScreeningTest(f, { screening: s, method, date: '2026-03', result: 'normal' }, A(3));
    expect(after.screenings[field]).toBe('2026-03-15');
    expect(after.screenings.fieldStamps?.[field]).toEqual(f.screenings.fieldStamps?.[field]);
    expect([after.screenings[screeningFieldName(r.choice.key)], after.screenings[screeningFieldName(r.result!.key)]]).toEqual([method, 'normal']);
    expect(active(after, s).map((x) => [x.method, x.date, x.result])).toEqual([[method, '2026-03', 'normal']]);
  });

  it('recording the same month by another method, held as a non-current row, makes it current as a new test', () => {
    let f = recordScreeningTest(woman(), { screening: 'breast', method: 'annual', date: '2023-09', result: 'normal' }, T(1));
    f = form(f, [['breast_frequency', 'biennial'], ['breast_result', 'abnormal']], T(2));
    const before = f;
    const after = recordScreeningTest(before, { screening: 'breast', method: 'annual', date: '2023-09', result: 'normal' }, T(3));
    asForm(after, form(before, [['breast_frequency', 'annual'], ['breast_result', 'normal']], T(3)));
  });
});

describe.each(SCREENINGS)('%s: a past test moved onto the current test\'s month and method (US-77 AC10)', (s) => {
  const [method] = methodsOf(s);
  const resultKey = ruleOf(s).result!.key;
  const test = (date: string, result: string): ScreeningTest => ({ screening: s, method, date, result });
  const two = (older: string, current: string) => recordScreeningTest(recordScreeningTest(woman(), test('2025-03', older), T(1)), test('2025-09', current), T(2));
  const idAt = (f: RoadmapFile, date: string) => active(f, s).find((r) => r.date === date)!.id;
  const held = (f: RoadmapFile) => screeningHistory(f, s).map((e) => [e.date, e.result, e.current]);
  const urgent = (f: RoadmapFile) => plans(f).full.some((card) => card.id.includes(s) && card.priority === 'urgent');

  it('a result that opens the follow-up is written as the form writes it', () => {
    const f = two(opening(s), plain(s));
    const after = correctScreeningTest(f, idAt(f, '2025-03'), test('2025-09', opening(s)), T(3));
    asForm(after, saveRecordScreening(f, resultKey, opening(s), T(3)));
    expect(held(after)).toEqual([['2025-09', opening(s), true]]);
    expect(urgent(after)).toBe(true);
  });

  it.each([
    ['no follow-up answer', []],
    ['scheduled', [['status', 'scheduled'], ['date', '2026-08']]],
    ['completed', [['status', 'completed'], ['date', '2025-11']]],
    ['agreed not to have it', [['status', 'agreed_not_having']]],
  ])('a normal result keeps the current result that opens it, every answer, stamp and card: %s', (_name, answers) => {
    const f = form(two(plain(s), opening(s)), answers.map(([k, v]) => [`${s}_followup_${k}`, v]), T(3));
    const after = correctScreeningTest(f, idAt(f, '2025-03'), test('2025-09', plain(s)), T(4));
    expect(after.screenings).toEqual(f.screenings);
    expect(plans(after)).toEqual(plans(f));
    expect(held(after)).toEqual([['2025-09', opening(s), true]]);
  });

  describe('the moved test is then edited again', () => {
    const before = two(opening(s), plain(s));
    const moved = correctScreeningTest(before, idAt(before, '2025-03'), test('2025-09', opening(s)), T(3));
    const id = idAt(moved, '2025-09');

    it('to a normal result: written as the form writes it', () => {
      const after = correctScreeningTest(moved, id, test('2025-09', plain(s)), T(4));
      asForm(after, saveRecordScreening(moved, resultKey, plain(s), T(4)));
      expect(held(after)).toEqual([['2025-09', plain(s), true]]);
      expect(urgent(after)).toBe(false);
    });

    it('to its first month: it keeps its result, stays current and is the only test', () => {
      const after = correctScreeningTest(moved, id, test('2025-03', opening(s)), T(4));
      asForm(after, saveRecordScreening(moved, ruleOf(s).dateKey!, '2025-03', T(4)));
      expect(held(after)).toEqual([['2025-03', opening(s), true]]);
      expect(urgent(after)).toBe(true);
    });

    it('saved unchanged: nothing is written', () => {
      expect(correctScreeningTest(moved, id, test('2025-09', opening(s)), T(4))).toBe(moved);
    });

    it('removed: no test is left', () => {
      const after = retractScreeningTest(moved, s, id, T(4));
      expect(held(after)).toEqual([]);
      expect(after.screenings[screeningFieldName(resultKey)] || null).toBeNull();
    });
  });
});

it('colorectal: where the form asks the current result again after a completed follow-up, a result that opens the follow-up starts it again (US-77 AC10)', () => {
  let f = recordScreeningTest(woman(), fit('2023-01', 'abnormal'), T(1));
  f = recordScreeningTest(f, fit('2024-01', 'abnormal'), T(2));
  f = form(f, [['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2024-03'], ['colorectal_last_date', '2025-10']], T(3));
  expect(screeningHistory(f, 'colorectal')[0]).toMatchObject({ date: '2025-10', result: null, current: true });
  const row = active(f, 'colorectal').find((r) => r.date === '2023-01')!;
  const after = correctScreeningTest(f, row.id, fit('2025-10', 'abnormal'), T(4));
  asForm(after, saveRecordScreening(f, 'colorectal_result', 'abnormal', T(4)));
  expect(screeningHistory(after, 'colorectal')[0]).toMatchObject({ date: '2025-10', result: 'abnormal', current: true });
  expect([after.screenings.colorectalFollowupStatus || null, after.screenings.colorectalFollowupDate || null]).toEqual([null, null]);
  expect(plans(after).full.some((card) => card.id.includes('colorectal') && card.priority === 'urgent')).toBe(true);
});
