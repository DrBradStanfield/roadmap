/**
 * US-77 AC10: a screening test edit's checks, as any client meets them (screening-test-edits.ts). The engine passes
 * them through unchanged (ios/engine/screening-tests.test.ts covers its door). Synthetic records only.
 */
import { describe, expect, it } from 'vitest';
import { saveRecordScreening } from './record-writes';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { recordScreeningTest, screeningHistory } from './screening-history';
import { applyScreeningTestEdit, type ScreeningTestEdit } from './screening-test-edits';

const NOW = '2026-09-01T09:00:00.000Z';
const base = (): RoadmapFile => {
  const f = createEmptyFile({ deviceId: 'd', now: NOW });
  return { ...f, profile: { ...f.profile, sex: 'female' as const, birthYear: 1970, birthMonth: 1 } };
};
const fit = (date: string) => ({ screening: 'colorectal' as const, method: 'fit_annual', date, result: 'normal' });
const withTest = () => recordScreeningTest(base(), fit('2026-03'), NOW);
const lines = (f: RoadmapFile) => screeningHistory(f, 'colorectal').map((e) => `${e.date} ${e.method} ${e.result ?? '-'}`);
const rowId = (f: RoadmapFile) => f.screeningHistory.find((r) => r.status === 'active')!.id;
/** The form's answers with no history row: the reader shows them as the derived entry. */
const formOnly = (result = 'normal') =>
  [['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2026-03'], ['colorectal_result', result]]
    .reduce((f, [k, v]) => saveRecordScreening(f, k, v, NOW), base());

const NOT_A_TEST = { ok: false, reason: 'invalid-value', message: 'That is not a test this screening offers.' };
const NO_SUCH_TEST = { ok: false, reason: 'not-found', message: 'There is no such test to change.' };

describe('applyScreeningTestEdit refusals (US-77 AC10)', () => {
  const cases: Array<[string, (f: RoadmapFile) => ScreeningTestEdit, object]> = [
    ['an unknown screening', () => ({ kind: 'screeningTest', ...fit('2026-03'), screening: 'nope' }), NOT_A_TEST],
    ['a method the screening does not offer', () => ({ kind: 'screeningTest', ...fit('2026-03'), method: 'nope' }), NOT_A_TEST],
    ['a result the screening does not offer', () => ({ kind: 'screeningTest', ...fit('2026-03'), result: 'nope' }), NOT_A_TEST],
    ['a month after this one', () => ({ kind: 'screeningTest', ...fit('2026-10') }), NOT_A_TEST],
    ['a month further back than the form offers', () => ({ kind: 'screeningTest', ...fit('2005-12') }), NOT_A_TEST],
    ['a day, not a month', () => ({ kind: 'screeningTest', ...fit('2026-03-04') }), NOT_A_TEST],
    ['a correction to a test not offered', (f) => ({ kind: 'screeningTestCorrect', id: rowId(f), ...fit('2026-10') }), NOT_A_TEST],
    ['a correction of an unknown id', () => ({ kind: 'screeningTestCorrect', id: 'missing', ...fit('2026-04') }), NO_SUCH_TEST],
    ['a correction of another screening\'s row', (f) => ({ kind: 'screeningTestCorrect', id: rowId(f), screening: 'cervical', method: 'hpv_every_5yr', date: '2026-04', result: null }), NO_SUCH_TEST],
    ['a retraction of an unknown id', () => ({ kind: 'screeningTestRetract', screening: 'colorectal', id: 'missing' }), NO_SUCH_TEST],
    ['a retraction under an unknown screening', (f) => ({ kind: 'screeningTestRetract', screening: 'nope', id: rowId(f) }), NO_SUCH_TEST],
    ['a retraction under another screening', (f) => ({ kind: 'screeningTestRetract', screening: 'cervical', id: rowId(f) }), NO_SUCH_TEST],
  ];
  it.each(cases)('refuses %s in the same words', (_name, make, refusal) => {
    const f = withTest();
    expect(applyScreeningTestEdit(f, make(f), NOW)).toEqual(refusal);
  });

  it('refuses a retraction of a row already retracted', () => {
    const f = withTest();
    const id = rowId(f);
    const once = applyScreeningTestEdit(f, { kind: 'screeningTestRetract', screening: 'colorectal', id }, NOW);
    if (!once.ok) throw new Error('first retraction refused');
    expect(applyScreeningTestEdit(once.file, { kind: 'screeningTestRetract', screening: 'colorectal', id }, NOW)).toEqual(NO_SUCH_TEST);
  });
});

describe('applyScreeningTestEdit writes (US-77 AC10)', () => {
  it('records a test the screening offers in an offered month', () => {
    const out = applyScreeningTestEdit(base(), { kind: 'screeningTest', ...fit('2026-03') }, NOW);
    expect(out.ok && lines(out.file)).toEqual(['2026-03 fit_annual normal']);
  });

  it('corrects the row the id names', () => {
    const f = withTest();
    const out = applyScreeningTestEdit(f, { kind: 'screeningTestCorrect', id: rowId(f), ...fit('2026-02') }, NOW);
    expect(out.ok && lines(out.file)).toEqual(['2026-02 fit_annual normal']);
  });

  it.each([['a history row', (f: RoadmapFile) => rowId(f), (f: RoadmapFile) => f], ['the derived entry', () => null, (f: RoadmapFile) => ({ ...f, screeningHistory: [] })]] as const)(
    'corrects the result of a test older than the months offered, in %s, and keeps its month', (_name, idOf, held) => {
      const old = held(recordScreeningTest(base(), { screening: 'colorectal', method: 'colonoscopy_10yr', date: '2006-09', result: 'normal' }, NOW));
      const edit = { kind: 'screeningTestCorrect' as const, id: idOf(old), screening: 'colorectal', method: 'colonoscopy_10yr', result: 'abnormal' };
      const LATER = '2027-03-01T09:00:00.000Z';
      const out = applyScreeningTestEdit(old, { ...edit, date: '2006-09' }, LATER);
      expect(out.ok && lines(out.file)).toEqual(['2006-09 colonoscopy_10yr abnormal']);
      expect(out.ok && out.file.screeningHistory.filter((r) => r.status === 'active')).toHaveLength(1);
      expect(applyScreeningTestEdit(old, { ...edit, date: '2006-08' }, LATER)).toEqual(NOT_A_TEST);
      expect(applyScreeningTestEdit(old, { ...edit, kind: 'screeningTest', date: '2006-09' }, LATER)).toEqual(NOT_A_TEST);
    });

  it('retracts the row the id names', () => {
    const f = withTest();
    const out = applyScreeningTestEdit(f, { kind: 'screeningTestRetract', screening: 'colorectal', id: rowId(f) }, NOW);
    expect(out.ok && lines(out.file)).toEqual([]);
  });

  it('lets a null id through to the derived entry', () => {
    const out = applyScreeningTestEdit(formOnly(), { kind: 'screeningTestRetract', screening: 'colorectal', id: null }, NOW);
    expect(out.ok && lines(out.file)).toEqual([]);
  });
});

describe('a null id names only the derived entry (US-77 AC10)', () => {
  const nullEdits: Array<[string, ScreeningTestEdit]> = [
    ['a correction', { kind: 'screeningTestCorrect', id: null, ...fit('2026-02') }],
    ['a removal', { kind: 'screeningTestRetract', screening: 'colorectal', id: null }],
  ];
  /** Records with no derived entry the write could act on: none at all, or answers the history cannot adopt. */
  const noDerived: Array<[string, () => RoadmapFile]> = [
    ['an empty record', base],
    ['a record cleared to not yet started', () => saveRecordScreening(formOnly(), 'colorectal_method', 'not_yet_started', NOW)],
  ];
  const cross = noDerived.flatMap(([rec, make]) => nullEdits.map(([e, edit]) => [`${e} on ${rec}`, make, edit] as const));

  it.each(cross)('refuses %s with a null id', (_name, make, edit) => {
    expect(applyScreeningTestEdit(make(), edit, NOW)).toEqual(NO_SUCH_TEST);
  });

  /** Answers saved by a device whose clock reads a later month: the reader (judged at the file's save time) shows the
   *  month, the write at this `now` cannot adopt it. */
  const aheadClock = () => {
    const later = '2027-02-01T09:00:00.000Z';
    return [['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2027-01'], ['colorectal_result', 'normal']]
      .reduce((f, [k, v]) => saveRecordScreening(f, k, v, later), base());
  };
  it('refuses a null id on answers the reader shows but the write cannot adopt (a month after this one)', () => {
    const f = aheadClock();
    expect(screeningHistory(f, 'colorectal').map((e) => [e.derived, e.date])).toEqual([[true, '2027-01']]);
    for (const [, edit] of nullEdits) expect(applyScreeningTestEdit(f, edit, NOW)).toEqual(NO_SUCH_TEST);
  });

  it('still records the first test on an empty screening (the add has no id)', () => {
    const out = applyScreeningTestEdit(base(), { kind: 'screeningTest', ...fit('2026-03') }, NOW);
    expect(out.ok && lines(out.file)).toEqual(['2026-03 fit_annual normal']);
  });

  it('passes a null id only when the write changes the file or re-saves the derived entry as shown', () => {
    // A stored result the screening does not offer reads as none, so that entry stays one the write takes.
    const records: Array<() => RoadmapFile> = [...noDerived.map(([, m]) => m), withTest, () => formOnly(), () => formOnly('nope'), aheadClock];
    const edits: ScreeningTestEdit[] = [...nullEdits.map(([, e]) => e), { kind: 'screeningTestCorrect', id: null, ...fit('2026-03') }];
    for (const make of records) for (const edit of edits) {
      const f = make();
      const out = applyScreeningTestEdit(f, edit, NOW);
      if (!out.ok) continue;
      const shown = screeningHistory(f, 'colorectal').find((e) => e.derived);
      const sameValues = edit.kind === 'screeningTestCorrect' && !!shown
        && shown.method === edit.method && shown.date === edit.date && shown.result === edit.result;
      expect(sameValues || JSON.stringify(out.file) !== JSON.stringify(f)).toBe(true);
    }
  });

  it.each<[string, ScreeningTestEdit]>([
    ['a correction', { kind: 'screeningTestCorrect', id: null, ...fit('2026-02') }],
    ['a removal', { kind: 'screeningTestRetract', screening: 'colorectal', id: null }],
  ])('refuses %s with a null id while a row holds the test', (_name, edit) => {
    const f = withTest();
    expect(screeningHistory(f, 'colorectal').some((e) => e.derived)).toBe(false);
    expect(applyScreeningTestEdit(f, edit, NOW)).toEqual(NO_SUCH_TEST);
  });

  it('corrects the derived entry with a null id when no row holds it', () => {
    const f = formOnly();
    expect(screeningHistory(f, 'colorectal').map((e) => e.derived)).toEqual([true]);
    const out = applyScreeningTestEdit(f, { kind: 'screeningTestCorrect', id: null, ...fit('2026-02') }, NOW);
    expect(out.ok && lines(out.file)).toEqual(['2026-02 fit_annual normal']);
  });

  it('removes the derived entry with a null id when no row holds it', () => {
    const out = applyScreeningTestEdit(formOnly(), { kind: 'screeningTestRetract', screening: 'colorectal', id: null }, NOW);
    expect(out.ok && lines(out.file)).toEqual([]);
  });
});
