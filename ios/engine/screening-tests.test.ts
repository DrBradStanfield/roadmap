import { describe, expect, it } from 'vitest';
import type { Edit } from './contract';
import { screeningResultQuestions, screeningResults } from '../../packages/health-core/src/screening-test-sheet';
import { ruleOf } from '../../packages/health-core/src/screening-rules';
import { computePlan } from '../../packages/health-core/src/plan';
import { SCREENING_TEST_IDS, createEmptyFile } from '../../packages/health-core/src/roadmap-file';
import { applyEditJson, newRecordJson, planJson, screenJson } from './entry';
import type { Refusal } from './my-data';

const NOW = '2026-09-01T09:00:00.000Z';
const DEVICE = 'ios-1';
const start = () => {
  const born = JSON.parse(applyEditJson(newRecordJson(NOW, DEVICE, 'en-NZ', 'Pacific/Auckland'), JSON.stringify({ kind: 'profile', sex: 'female', birthYear: 1970, birthMonth: 1 }), NOW, DEVICE));
  return born.record as string;
};

function edit(record: string, e: Edit): { ok: boolean; record?: string; reason?: string } {
  try {
    return JSON.parse(applyEditJson(record, JSON.stringify(e), NOW, DEVICE));
  } catch (error) {
    return { ok: false, reason: (error as Refusal).reason };
  }
}
const ok = (record: string, e: Edit) => {
  const out = edit(record, e);
  if (!out.ok || !out.record) throw new Error(`refused: ${out.reason}`);
  return out.record;
};
type Entry = { id: string | null; dateLabel: string; methodLabel: string; resultLabel: string | null; derived: boolean };
const history = (record: string, screening = 'colorectal'): Entry[] =>
  JSON.parse(screenJson(record, NOW, DEVICE)).myData.screeningHistory[screening];
const lines = (record: string, screening = 'colorectal') =>
  history(record, screening).map((e) => `${e.dateLabel} · ${e.methodLabel} · ${e.resultLabel ?? '-'}${e.derived ? ' (derived)' : ''}`);
const fit = (date: string, result: string | null = 'normal'): Edit => ({ kind: 'screeningTest', screening: 'colorectal', method: 'fit_annual', date, result });

describe('screening test edits through applyEditJson', () => {
  it('marks the current test, the one the plan uses, after a year typo fixed to an older month (US-77 AC10)', () => {
    let record = ok(start(), { kind: 'screeningTest', screening: 'colorectal', method: 'colonoscopy_10yr', date: '2021-06', result: 'normal' });
    record = ok(record, fit('2025-09'));
    const fitRow = history(record).find((e) => e.dateLabel === 'Sep 2025')!.id;
    record = ok(record, { kind: 'screeningTestCorrect', id: fitRow, screening: 'colorectal', method: 'fit_annual', date: '2019-03', result: 'normal' });
    const entries = JSON.parse(screenJson(record, NOW, DEVICE)).myData.screeningHistory.colorectal as Array<Entry & { current: boolean }>;
    expect(entries.map((e) => [e.dateLabel, e.current])).toEqual([['Jun 2021', false], ['Mar 2019', true]]);
  });

  it('records two tests, then lists both newest first in screenJson', () => {
    const record = ok(ok(start(), fit('2025-09')), fit('2026-08', 'abnormal'));
    expect(lines(record)).toEqual(['Aug 2026 · FIT test (annual) · Abnormal', 'Sep 2025 · FIT test (annual) · Normal']);
    expect(JSON.parse(record).screenings).toMatchObject({ colorectalLastDate: '2026-08', colorectalResult: 'abnormal' });
  });

  it('every screening is listed, empty when it has no test', () => {
    expect(Object.keys(JSON.parse(screenJson(start(), NOW, DEVICE)).myData.screeningHistory).sort())
      .toEqual(['breast', 'cervical', 'colorectal', 'dexa', 'lung', 'prostate']);
    expect(history(start())).toEqual([]);
  });

  it('corrects by id, and retracts by id back to the older test', () => {
    const record = ok(ok(start(), fit('2025-09')), fit('2026-08'));
    const newest = history(record)[0].id!;
    const corrected = ok(record, { kind: 'screeningTestCorrect', id: newest, screening: 'colorectal', method: 'fit_annual', date: '2026-07', result: 'abnormal' });
    expect(lines(corrected)).toEqual(['Jul 2026 · FIT test (annual) · Abnormal', 'Sep 2025 · FIT test (annual) · Normal']);
    const retracted = ok(corrected, { kind: 'screeningTestRetract', screening: 'colorectal', id: history(corrected)[0].id });
    expect(lines(retracted)).toEqual(['Sep 2025 · FIT test (annual) · Normal']);
    expect(JSON.parse(retracted).screenings).toMatchObject({ colorectalLastDate: '2025-09', colorectalResult: 'normal' });
  });

  it('a form answer shows as a derived entry, which a correct with a null id turns into a row', () => {
    const answered = ok(ok(start(), { kind: 'screening', key: 'colorectal_method', value: 'fit_annual' }), { kind: 'screening', key: 'colorectal_last_date', value: '2025-09' });
    expect(lines(answered)).toEqual(['Sep 2025 · FIT test (annual) · - (derived)']);
    const corrected = ok(answered, { kind: 'screeningTestCorrect', id: null, screening: 'colorectal', method: 'fit_annual', date: '2025-09', result: 'normal' });
    expect(lines(corrected)).toEqual(['Sep 2025 · FIT test (annual) · Normal']);
  });

  it.each([
    ['fit_annual', '2025-09', '2025-09'],
    ['fit_annual', '2025-09-01', '2025-09'],
    ['fit_annual', '2025-13', null],
    ['annual_ldct', '2025-09', null],
    ['not_yet_started', '2025-09', null],
  ])('US-77 AC30 current test from %s and %s', (method, date, expected) => {
    const file = JSON.parse(start());
    file.screenings = { ...file.screenings, colorectalMethod: method, colorectalLastDate: date };
    const entries = history(JSON.stringify(file));
    if (expected === null) expect(entries).toEqual([]);
    else expect(entries).toMatchObject([{ id: null, method, date: expected, current: true, derived: true }]);
  });

  it.each(['2015-12', '2014-05', '2006-01'])('US-06 AC16a: a last colonoscopy in %s is taken by the form, an added test and a corrected one, and the plan says overdue', (date) => {
    const cards = (record: string) => {
      const file = JSON.parse(record);
      file.profile.heightCm = 165;
      const web = computePlan(file, new Date(NOW))!.results.suggestions;
      const phone = JSON.parse(planJson(JSON.stringify(file), NOW, DEVICE)).suggestions as Array<{ id: string }>;
      return [web, phone].map((list) => list.map((s) => s.id).filter((id) => id.startsWith('screening-colorectal')));
    };
    const overdue = [['screening-colorectal-overdue'], ['screening-colorectal-overdue']];
    const chosen = ok(start(), { kind: 'screening', key: 'colorectal_method', value: 'colonoscopy_10yr' });
    expect(cards(ok(chosen, { kind: 'screening', key: 'colorectal_last_date', value: date }))).toEqual(overdue);
    const added = ok(start(), { kind: 'screeningTest', screening: 'colorectal', method: 'colonoscopy_10yr', date, result: 'normal' });
    expect(cards(added)).toEqual(overdue);
    const recent = ok(start(), { kind: 'screeningTest', screening: 'colorectal', method: 'colonoscopy_10yr', date: '2024-05', result: 'normal' });
    expect(cards(ok(recent, { kind: 'screeningTestCorrect', id: history(recent)[0].id, screening: 'colorectal', method: 'colonoscopy_10yr', date, result: 'normal' }))).toEqual(overdue);
    expect(JSON.parse(screenJson(added, NOW, DEVICE)).myData.months.past).toContain(date);
  });

  it.each<[string, Edit, string]>([
    ['an unknown screening', { kind: 'screeningTest', screening: 'skin', method: 'fit_annual', date: '2025-09', result: null }, 'invalid-value'],
    ['a method the screening lacks', { kind: 'screeningTest', screening: 'colorectal', method: 'annual', date: '2025-09', result: null }, 'invalid-value'],
    ['a future month', fit('2026-10'), 'invalid-value'],
    ['a month before January twenty years ago', fit('2005-12'), 'invalid-value'],
    ['a result the screening lacks', fit('2025-09', 'osteopenia'), 'invalid-value'],
    ['a correct of an unknown id', { kind: 'screeningTestCorrect', id: 'nope', screening: 'colorectal', method: 'fit_annual', date: '2025-09', result: null }, 'not-found'],
    ['a retract of an unknown id', { kind: 'screeningTestRetract', screening: 'colorectal', id: 'nope' }, 'not-found'],
  ])('refuses %s', (_name, e, reason) => {
    expect(edit(start(), e)).toMatchObject({ ok: false, reason });
  });
});

describe('screeningResults: each screening\'s result answers, for the add sheet', () => {
  it('lists the result question\'s answers for every screening that has one, in its order; prostate has none', () => {
    const lists = screeningResults();
    for (const id of SCREENING_TEST_IDS) {
      const options = ((ruleOf(id).result?.options ?? []) as ReadonlyArray<{ value: string; label: string }>).filter((o) => o.value !== '');
      expect(lists[id], id).toEqual(options.map(({ value, label }) => ({ value, label })));
    }
    expect(lists.colorectal.map((o) => o.value)).toEqual(expect.arrayContaining(['normal', 'abnormal']));
    expect(lists.prostate).toEqual([]);
  });

  it('reaches the screen JSON beside the history', () => {
    const screen = JSON.parse(screenJson(JSON.stringify(createEmptyFile({ deviceId: 'd', now: '2026-12-10T00:00:00.000Z' })), '2026-12-10T09:00:00.000Z', 'd', '{}'));
    expect(screen.myData.screeningResults).toEqual(screeningResults());
    expect(screen.myData.screeningResultQuestions).toEqual(screeningResultQuestions());
  });

  it('keeps the result lists in their original order', () => {
    const cancer = [{ value: 'normal', label: 'Normal' }, { value: 'abnormal', label: 'Abnormal' }, { value: 'awaiting', label: 'Awaiting results' }];
    expect(screeningResults()).toEqual({
      colorectal: cancer, breast: cancer, cervical: cancer, lung: cancer, prostate: [],
      dexa: [{ value: 'normal', label: 'Normal' }, { value: 'osteopenia', label: 'Osteopenia' }, { value: 'osteoporosis', label: 'Osteoporosis' }, { value: 'awaiting', label: 'Awaiting results' }],
    });
  });

  it('names the result question, the form\'s own words, for every screening that has one, so the step has a heading before the form asks', () => {
    expect(screeningResultQuestions()).toEqual({ colorectal: 'Result', breast: 'Result', cervical: 'Result', lung: 'Result', dexa: 'Result' });
  });
});
