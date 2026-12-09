/**
 * The screening test history (record demo, 9 Dec): recording a test adds a row beside the scalars, the merge and
 * the erase treat the rows as the other append-only rows, and a file from before the rows still lists its test.
 * Synthetic records only.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020';
import { buildErasedFile } from './erase';
import { mergeFiles } from './merge';
import { migrateFile } from './migrate';
import { readableView } from './readable-rows';
import { saveRecordScreening } from './record-writes';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { writeScreeningDates } from './upload-screening';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory } from './screening-history';

const ctx = { deviceId: 'd', now: '2026-01-01T00:00:00.000Z' };
const T1 = '2026-02-01T10:00:00.000Z';
const T2 = '2026-03-01T10:00:00.000Z';
const T3 = '2026-04-01T10:00:00.000Z';
const empty = (): RoadmapFile => createEmptyFile(ctx);
const fit = (date: string, result: string | null = 'normal') => ({ screening: 'colorectal' as const, method: 'fit_annual', date, result });
const active = (file: RoadmapFile) => file.screeningHistory.filter((r) => r.status === 'active');
const shown = (file: RoadmapFile) => screeningHistory(file, 'colorectal').map((e) => [e.dateLabel, e.methodLabel, e.resultLabel, e.derived]);
const roundTrip = (file: RoadmapFile) => migrateFile(JSON.parse(JSON.stringify(file)), ctx);

describe('recordScreeningTest', () => {
  it('a second test adds to the list; the scalars hold the newest', () => {
    const file = recordScreeningTest(recordScreeningTest(empty(), fit('2025-09'), T1), fit('2026-03', 'abnormal'), T2);
    expect(shown(file)).toEqual([
      ['Mar 2026', 'FIT test (annual)', 'Abnormal', false],
      ['Sep 2025', 'FIT test (annual)', 'Normal', false],
    ]);
    expect(file.screenings).toMatchObject({ colorectalMethod: 'fit_annual', colorectalLastDate: '2026-03', colorectalResult: 'abnormal' });
  });

  it('writes the same scalars as the form answering method, month and result in turn', () => {
    const start = recordScreeningTest(empty(), { screening: 'colorectal', method: 'colonoscopy_10yr', date: '2020-05', result: 'abnormal' }, T1);
    const viaForm = [['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2025-09'], ['colorectal_result', 'normal']]
      .reduce((f, [k, v]) => saveRecordScreening(f, k, v, T2), start);
    expect(recordScreeningTest(start, fit('2025-09'), T2).screenings).toEqual(viaForm.screenings);
  });

  it('the same test twice adds nothing; a changed result is a correction', () => {
    const once = recordScreeningTest(empty(), fit('2025-09'), T1);
    expect(recordScreeningTest(once, fit('2025-09'), T2).screeningHistory).toEqual(once.screeningHistory);
    const corrected = recordScreeningTest(once, fit('2025-09', 'abnormal'), T2);
    const [old, next] = corrected.screeningHistory;
    expect(old).toEqual({ ...once.screeningHistory[0], status: 'entered-in-error' });
    expect(next).toMatchObject({ status: 'active', result: 'abnormal', correctsId: old.id, createdAt: T2 });
    expect(shown(corrected)).toEqual([['Sep 2025', 'FIT test (annual)', 'Abnormal', false]]);
  });

  it('refuses a method, month or result the screening does not offer, leaving the file as it was', () => {
    const file = empty();
    expect(recordScreeningTest(file, { ...fit('2025-09'), method: 'not_yet_started' }, T1)).toBe(file);
    expect(recordScreeningTest(file, fit('2025-13'), T1)).toBe(file);
    expect(recordScreeningTest(file, fit('2025-09', 'osteoporosis'), T1)).toBe(file);
    expect(recordScreeningTest(file, { screening: 'prostate', method: 'will_screen', date: '2025-09', result: 'normal' }, T1)).toBe(file);
  });
});

/** Two FIT tests recorded: Sep 2024 normal (older), Sep 2025 normal (current). */
const two = () => recordScreeningTest(recordScreeningTest(empty(), fit('2024-09'), T1), fit('2025-09'), T2);
const rowAt = (file: RoadmapFile, date: string) => active(file).find((r) => r.date === date)!;
const scalars = (file: RoadmapFile) => {
  const s = file.screenings;
  return [s.colorectalMethod ?? null, s.colorectalLastDate ?? null, s.colorectalResult ?? null];
};
const formOnly = (pairs: string[][]) => pairs.reduce((f, [k, v]) => saveRecordScreening(f, k, v, T1), empty());

describe('correctScreeningTest', () => {
  it.each([
    {
      name: 'the current test\'s result: scalars follow',
      run: (f: RoadmapFile) => correctScreeningTest(f, rowAt(f, '2025-09').id, fit('2025-09', 'abnormal'), T3),
      shows: [['Sep 2025', 'Abnormal'], ['Sep 2024', 'Normal']], scalars: ['fit_annual', '2025-09', 'abnormal'],
    },
    {
      name: 'the current test\'s month: scalars follow',
      run: (f: RoadmapFile) => correctScreeningTest(f, rowAt(f, '2025-09').id, fit('2025-08'), T3),
      shows: [['Aug 2025', 'Normal'], ['Sep 2024', 'Normal']], scalars: ['fit_annual', '2025-08', 'normal'],
    },
    {
      name: 'an older test: scalars stay',
      run: (f: RoadmapFile) => correctScreeningTest(f, rowAt(f, '2024-09').id, fit('2024-10', 'abnormal'), T3),
      shows: [['Sep 2025', 'Normal'], ['Oct 2024', 'Abnormal']], scalars: ['fit_annual', '2025-09', 'normal'],
    },
    {
      name: 'onto another test\'s slot: both replaced by one row',
      run: (f: RoadmapFile) => correctScreeningTest(f, rowAt(f, '2024-09').id, fit('2025-09', 'abnormal'), T3),
      shows: [['Sep 2025', 'Abnormal']], scalars: ['fit_annual', '2025-09', 'abnormal'],
    },
  ])('$name', ({ run, shows, scalars: want }) => {
    const before = two();
    const after = run(before);
    const corrected = after.screeningHistory.filter((r) => r.correctsId !== null);
    expect(corrected).toHaveLength(1);
    expect(after.screeningHistory.find((r) => r.id === corrected[0].correctsId)!.status).toBe('entered-in-error');
    expect(screeningHistory(after, 'colorectal').map((e) => [e.dateLabel, e.resultLabel])).toEqual(shows);
    expect(scalars(after)).toEqual(want);
  });

  it('a derived entry (null id): adopted as a row, then corrected; the scalars follow (US-77 AC10)', () => {
    const old = formOnly([['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2025-09'], ['colorectal_result', 'normal']]);
    const after = correctScreeningTest(old, null, fit('2025-08', 'abnormal'), T2);
    expect(scalars(after)).toEqual(['fit_annual', '2025-08', 'abnormal']);
    const [adopted, corrected] = after.screeningHistory;
    expect(adopted).toMatchObject({ date: '2025-09', result: 'normal', status: 'entered-in-error', correctsId: null });
    expect(corrected).toMatchObject({ date: '2025-08', result: 'abnormal', status: 'active', correctsId: adopted.id });
  });

  it.each([
    ['an unknown id', (f: RoadmapFile) => correctScreeningTest(f, 'nope', fit('2025-08'), T3)],
    ['an unchanged test', (f: RoadmapFile) => correctScreeningTest(f, rowAt(f, '2025-09').id, fit('2025-09'), T3)],
    ['another screening', (f: RoadmapFile) => correctScreeningTest(f, rowAt(f, '2025-09').id, { screening: 'dexa', method: 'dexa_scan', date: '2025-09', result: 'normal' }, T3)],
    ['an offer the screening lacks', (f: RoadmapFile) => correctScreeningTest(f, rowAt(f, '2025-09').id, fit('2025-09', 'osteopenia'), T3)],
  ])('refuses %s, leaving the file as it was', (_name, run) => {
    const before = two();
    expect(run(before)).toBe(before);
  });

  it('stays corrected when merged with a stale copy, either order', () => {
    const stale = two();
    const after = correctScreeningTest(stale, rowAt(stale, '2025-09').id, fit('2025-09', 'abnormal'), T3);
    for (const merged of [mergeFiles(stale, after, { deviceId: 'm', now: T3 }), mergeFiles(after, stale, { deviceId: 'm', now: T3 })]) {
      expect(screeningHistory(merged, 'colorectal').map((e) => [e.dateLabel, e.resultLabel])).toEqual([['Sep 2025', 'Abnormal'], ['Sep 2024', 'Normal']]);
      expect(scalars(merged)).toEqual(['fit_annual', '2025-09', 'abnormal']);
    }
  });
});

describe('retractScreeningTest', () => {
  it.each([
    {
      name: 'the current test: scalars move to the newest left',
      run: (f: RoadmapFile) => retractScreeningTest(f, 'colorectal', rowAt(f, '2025-09').id, T3),
      shows: ['Sep 2024'], scalars: ['fit_annual', '2024-09', 'normal'],
    },
    {
      name: 'an older test: scalars stay',
      run: (f: RoadmapFile) => retractScreeningTest(f, 'colorectal', rowAt(f, '2024-09').id, T3),
      shows: ['Sep 2025'], scalars: ['fit_annual', '2025-09', 'normal'],
    },
    {
      name: 'both: scalars cleared through the form path',
      run: (f: RoadmapFile) => retractScreeningTest(retractScreeningTest(f, 'colorectal', rowAt(f, '2025-09').id, T3), 'colorectal', rowAt(f, '2024-09').id, T3),
      shows: [], scalars: ['', '', ''], // the form path stores a clear as ''
    },
  ])('$name', ({ run, shows, scalars: want }) => {
    const after = run(two());
    expect(screeningHistory(after, 'colorectal').map((e) => e.dateLabel)).toEqual(shows);
    expect(after.screeningHistory.filter((r) => r.correctsId !== null)).toEqual([]);
    expect(scalars(after)).toEqual(want);
  });

  it('clears the clears the form would: the follow-up of an abnormal result goes with it', () => {
    const f = recordScreeningTest(empty(), fit('2025-09', 'abnormal'), T1);
    const withFollowup = saveRecordScreening(f, 'colorectal_followup_status', 'scheduled', T2);
    const after = retractScreeningTest(withFollowup, 'colorectal', rowAt(withFollowup, '2025-09').id, T3);
    expect(after.screenings).toEqual(saveRecordScreening(withFollowup, 'colorectal_method', '', T3).screenings);
  });

  it('a derived entry (null id) clears the scalars; prostate\'s date goes too', () => {
    const old = formOnly([['prostate_discussion', 'will_screen'], ['prostate_last_date', '2025-09']]);
    const after = retractScreeningTest(old, 'prostate', null, T2);
    expect(screeningHistory(after, 'prostate')).toEqual([]);
    expect(after.screenings).toMatchObject({ prostateDiscussion: '', prostateLastDate: '' });
  });

  it.each([
    ['an unknown id', (f: RoadmapFile) => retractScreeningTest(f, 'colorectal', 'nope', T3)],
    ['a row of another screening', (f: RoadmapFile) => retractScreeningTest(f, 'breast', rowAt(f, '2025-09').id, T3)],
    ['a null id with no derived entry', (f: RoadmapFile) => retractScreeningTest(f, 'colorectal', null, T3)],
  ])('refuses %s, leaving the file as it was', (_name, run) => {
    const before = two();
    expect(run(before)).toBe(before);
  });

  it('stays retracted when merged with a stale copy, either order', () => {
    const stale = two();
    const after = retractScreeningTest(stale, 'colorectal', rowAt(stale, '2025-09').id, T3);
    for (const merged of [mergeFiles(stale, after, { deviceId: 'm', now: T3 }), mergeFiles(after, stale, { deviceId: 'm', now: T3 })]) {
      expect(screeningHistory(merged, 'colorectal').map((e) => e.dateLabel)).toEqual(['Sep 2024']);
      expect(scalars(merged)).toEqual(['fit_annual', '2024-09', 'normal']);
    }
  });
});

describe('screeningHistory reader', () => {
  it('lists the current scalar test of a file from before the rows, without writing it', () => {
    const scalars = [['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2025-09'], ['colorectal_result', 'normal']]
      .reduce((f, [k, v]) => saveRecordScreening(f, k, v, T1), empty());
    const { screeningHistory: _rows, ...old } = scalars;
    const file = roundTrip(old as RoadmapFile);
    expect(file.screeningHistory).toEqual([]);
    expect(screeningHistory(file, 'colorectal')).toEqual([{
      id: null, method: 'fit_annual', methodLabel: 'FIT test (annual)', date: '2025-09', dateLabel: 'Sep 2025',
      result: 'normal', resultLabel: 'Normal', derived: true,
    }]);
  });

  it('after a form edit of the scalars, keeps the rows and shows the new scalar test beside them', () => {
    const file = recordScreeningTest(empty(), fit('2025-09'), T1);
    const edited = saveRecordScreening(file, 'colorectal_last_date', '2026-03', T2);
    expect(edited.screeningHistory).toEqual(file.screeningHistory);
    expect(shown(edited)).toEqual([
      ['Mar 2026', 'FIT test (annual)', 'Normal', true],
      ['Sep 2025', 'FIT test (annual)', 'Normal', false],
    ]);
  });
});

describe('screening history in the merge', () => {
  it('keeps both devices\' different tests', () => {
    const base = empty();
    const a = recordScreeningTest(base, fit('2024-09'), T1);
    const b = recordScreeningTest(base, fit('2025-09'), T2);
    const merged = mergeFiles(a, b, { deviceId: 'm', now: T3 });
    expect(active(merged).map((r) => r.date).sort()).toEqual(['2024-09', '2025-09']);
    expect(mergeFiles(b, a, { deviceId: 'm', now: T3 }).screeningHistory).toEqual(merged.screeningHistory);
  });

  it('the same test on both devices leaves one active row and one entry', () => {
    const base = empty();
    const merged = mergeFiles(recordScreeningTest(base, fit('2025-09'), T1), recordScreeningTest(base, fit('2025-09'), T2), { deviceId: 'm', now: T3 });
    expect(active(merged)).toHaveLength(1);
    expect(active(merged)[0].createdAt).toBe(T2);
    expect(shown(merged)).toEqual([['Sep 2025', 'FIT test (annual)', 'Normal', false]]);
  });

  it('a correction stays corrected against a copy that never saw it', () => {
    const stale = recordScreeningTest(empty(), fit('2025-09'), T1);
    const corrected = recordScreeningTest(stale, fit('2025-09', 'abnormal'), T2);
    const merged = mergeFiles(stale, corrected, { deviceId: 'm', now: T3 });
    expect(merged.screeningHistory).toHaveLength(2);
    expect(active(merged)).toEqual([expect.objectContaining({ result: 'abnormal', correctsId: stale.screeningHistory[0].id })]);
  });

  it('an erase lists the rows, and a stale copy cannot bring them back', () => {
    const stale = recordScreeningTest(empty(), fit('2025-09'), T1);
    const erased = buildErasedFile({ stored: stale, own: stale, device: null, ctx: { deviceId: 'e', now: T2 } });
    expect(erased.erasedRows!.ids).toContain(stale.screeningHistory[0].id);
    expect(mergeFiles(stale, erased, { deviceId: 'm', now: T3 }).screeningHistory).toEqual([]);
    expect(mergeFiles(erased, stale, { deviceId: 'm', now: T3 }).screeningHistory).toEqual([]);
  });

  it('past an erase that listed nothing, keeps only rows written at or after it, as a measurement', () => {
    const erased = { ...empty(), meta: { ...empty().meta, eraseEpoch: 1, erasedAt: T2 } };
    const loser = recordScreeningTest(recordScreeningTest(empty(), fit('2024-09'), T1), fit('2025-09'), T3);
    expect(mergeFiles(erased, loser, { deviceId: 'm', now: T3 }).screeningHistory.map((r) => r.date)).toEqual(['2025-09']);
  });
});

describe('screening history on disk', () => {
  const schema = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../docs/health-roadmap-file.schema.json'), 'utf8'));
  const validate = new Ajv2020({ allErrors: true, validateFormats: false }).compile(schema);

  it('round-trips through migrate and validates against the published schema', () => {
    const file = recordScreeningTest(empty(), fit('2025-09'), T1);
    const read = roundTrip(file);
    expect(read.screeningHistory).toEqual(file.screeningHistory);
    expect(validate(JSON.parse(JSON.stringify(read)))).toBe(true);
    expect(validate({ ...JSON.parse(JSON.stringify(read)), screeningHistory: [{ ...file.screeningHistory[0], date: '2025-09-01' }] })).toBe(false);
  });

  it('readers skip a row this build cannot draw, which stays in the file', () => {
    const file = recordScreeningTest(empty(), fit('2025-09'), T1);
    const odd = { ...file, screeningHistory: [...file.screeningHistory, { ...file.screeningHistory[0], id: 'x', screening: 'skin' }] } as unknown as RoadmapFile;
    const view = readableView(odd);
    expect(view.count).toBe(1);
    expect(view.file.screeningHistory).toEqual(file.screeningHistory);
    expect(roundTrip(odd).screeningHistory).toHaveLength(2);
  });
});

// US-77 AC10, the rule (2026-12-10 redesign): the scalars are the only authority for the current test; the rows are a
// log. After a history write the scalars' test has an active row, and a write moves the scalars only when it concerns
// the current test: the current row is gone, or the write records a later test, or one in the same month by another
// method. A target is written as the form writes it: method and month where they differ, then the result always.
describe('the rule: the scalars stay the authority; a write moves them only for the current test (US-77 AC10)', () => {
  const colonoscopy = (date: string, result: string | null = 'normal') => ({ screening: 'colorectal' as const, method: 'colonoscopy_10yr', date, result });
  const person = (f: RoadmapFile): RoadmapFile => ({ ...f, profile: { ...f.profile, sex: 'male', birthYear: 1970, birthMonth: 4, heightCm: 178 } });
  const T4 = '2026-05-01T10:00:00.000Z';
  const T5 = '2026-06-01T10:00:00.000Z';
  const now = new Date('2026-07-01T00:00:00.000Z');

  it('1 (R1): a newer abnormal FIT after a completed follow-up clears the follow-up, as the form does', () => {
    let f = person(recordScreeningTest(empty(), fit('2023-01', 'abnormal'), T1));
    f = saveRecordScreening(f, 'colorectal_followup_status', 'completed', T2);
    f = saveRecordScreening(f, 'colorectal_followup_date', '2023-03', T2);
    f = saveRecordScreening(f, 'colorectal_followup_interval_years', '3', T2);
    const after = recordScreeningTest(f, fit('2025-06', 'abnormal'), T3);
    // The method is unchanged, so the form writes only the month and the result.
    const viaForm = [['colorectal_last_date', '2025-06'], ['colorectal_result', 'abnormal']]
      .reduce((g, [k, v]) => saveRecordScreening(g, k, v, T3), f);
    expect(after.screenings).toEqual(viaForm.screenings);
    expect(after.screenings.colorectalFollowupStatus || null).toBeNull();
    expect(computePlan({ ...after, screeningHistory: [] }, now).results.suggestions).toEqual(computePlan(viaForm, now).results.suggestions);
    expect(computeRecordPlan({ ...after, screeningHistory: [] }, now)?.suggestions).toEqual(computeRecordPlan(viaForm, now)?.suggestions);
  });

  it('2 (R2): after the form moves the current test to an earlier month, an older record leaves the scalars alone', () => {
    let f = recordScreeningTest(empty(), colonoscopy('2024-01'), T1);
    f = saveRecordScreening(f, 'colorectal_last_date', '2021-05', T2);
    const after = recordScreeningTest(f, fit('2019-03'), T3);
    expect(after.screenings).toEqual(f.screenings);
    expect(scalars(after)).toEqual(['colonoscopy_10yr', '2021-05', 'normal']);
  });

  it('3 (tie): a test recorded in the scalars\' month by another method becomes current, and stays so through merges', () => {
    const legacy = formOnly([['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2025-05'], ['colorectal_result', 'abnormal']]);
    const after = recordScreeningTest(legacy, colonoscopy('2025-05'), T2);
    expect(scalars(after)).toEqual(['colonoscopy_10yr', '2025-05', 'normal']);
    for (const merged of [mergeFiles(after, legacy, { deviceId: 'm', now: T3 }), mergeFiles(legacy, after, { deviceId: 'm', now: T3 })]) {
      const then = recordScreeningTest(merged, fit('2019-03'), T4);
      expect(scalars(then)).toEqual(['colonoscopy_10yr', '2025-05', 'normal']);
    }
  });

  it('4: a null id is refused where a row holds the scalars\' month and method under another result', () => {
    const once = recordScreeningTest(empty(), fit('2025-09'), T1);
    const webEdited = saveRecordScreening(once, 'colorectal_result', 'abnormal', T2);
    expect(correctScreeningTest(webEdited, null, fit('2025-08'), T3)).toBe(webEdited);
    expect(retractScreeningTest(webEdited, 'colorectal', null, T3)).toBe(webEdited);
  });

  it('5: retracting the current test falls back to the newest left, its result written; the only test clears', () => {
    const start = recordScreeningTest(recordScreeningTest(empty(), fit('2024-09', 'abnormal'), T1), fit('2025-09'), T2);
    const back = retractScreeningTest(start, 'colorectal', rowAt(start, '2025-09').id, T3);
    expect(scalars(back)).toEqual(['fit_annual', '2024-09', 'abnormal']);
    const none = retractScreeningTest(back, 'colorectal', rowAt(back, '2024-09').id, T4);
    expect(scalars(none).map((v) => v ?? '')).toEqual(['', '', '']);
  });

  it('6: a non-current row corrected to a later month becomes current; the current one moved before another, the other does', () => {
    const start = two();
    const later = correctScreeningTest(start, rowAt(start, '2024-09').id, fit('2026-03'), T3);
    expect(scalars(later)).toEqual(['fit_annual', '2026-03', 'normal']);
    const back = correctScreeningTest(later, rowAt(later, '2026-03').id, fit('2023-09'), T4);
    expect(scalars(back)).toEqual(['fit_annual', '2025-09', 'normal']);
  });

  it('7: form method and month changes between writes stand; an older record adopts the form\'s test and leaves the scalars', () => {
    let f = recordScreeningTest(empty(), fit('2025-09'), T1);
    f = saveRecordScreening(f, 'colorectal_method', 'colonoscopy_10yr', T2);
    f = saveRecordScreening(f, 'colorectal_last_date', '2025-11', T2);
    f = saveRecordScreening(f, 'colorectal_result', 'normal', T2);
    const after = recordScreeningTest(f, fit('2019-03'), T3);
    expect(after.screenings).toEqual(f.screenings);
    expect(shown(after).map((e) => e.slice(0, 2))).toEqual([['Nov 2025', 'Colonoscopy (every 10 years)'], ['Sep 2025', 'FIT test (annual)'], ['Mar 2019', 'FIT test (annual)']]);
    expect(active(after).every((r) => r.status === 'active')).toBe(true);
  });

  it('8: a newer test with no result writes the scalars the form would for the same answers', () => {
    const start = recordScreeningTest(empty(), fit('2024-09', 'abnormal'), T1);
    const after = recordScreeningTest(start, fit('2025-09', null), T2);
    const viaForm = [['colorectal_last_date', '2025-09'], ['colorectal_result', '']]
      .reduce((g, [k, v]) => saveRecordScreening(g, k, v, T2), start);
    expect(after.screenings).toEqual(viaForm.screenings);
  });

  it('9: as built, one device adopting and retracting while another adopts can leave the scalars cleared beside an active row', () => {
    const legacy = formOnly([['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2025-05'], ['colorectal_result', 'normal']]);
    const a = retractScreeningTest(legacy, 'colorectal', null, T2);
    const b = recordScreeningTest(legacy, fit('2019-03'), T3);
    const merged = mergeFiles(a, b, { deviceId: 'm', now: T4 });
    expect(scalars(merged).slice(0, 2).map((v) => v ?? '')).toEqual(['', '']);
    expect(active(merged).map((r) => r.date).sort()).toEqual(['2019-03', '2025-05']);
  });

  it('adopting reads the colorectal result the form shows: a result reopened by a newer test is not minted for it', () => {
    let f = formOnly([['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2023-01'], ['colorectal_result', 'abnormal']]);
    f = saveRecordScreening(f, 'colorectal_followup_status', 'completed', T1);
    f = saveRecordScreening(f, 'colorectal_followup_date', '2023-03', T1);
    f = saveRecordScreening(f, 'colorectal_last_date', '2025-06', T2); // the form now shows the result blank
    const after = recordScreeningTest(f, fit('2019-03'), T3);
    expect(after.screeningHistory.find((r) => r.date === '2025-06')?.result).toBeNull();
  });

  it('an upload that moves the screening date forward leaves a state the rule handles', () => {
    const start = recordScreeningTest(empty(), fit('2024-09'), T1);
    const uploaded = writeScreeningDates(start, [['colorectal_last_date', '2025-10-15']], T2).file;
    const after = recordScreeningTest(uploaded, fit('2019-03'), T3);
    expect(after.screenings).toEqual(uploaded.screenings);
    // The upload's day reads as its month: that test is adopted as a row and stays current.
    expect(active(after).map((r) => r.date).sort()).toEqual(['2019-03', '2024-09', '2025-10']);
    expect(shown(after)[0].slice(0, 2)).toEqual(['Oct 2025', 'FIT test (annual)']);
  });

  it('property: random writes and form edits keep the rule, never mutate a row, and merge commutes and is idempotent', () => {
    const dates = ['2019-03', '2021-06', '2023-09', '2024-05', '2025-09'];
    const results = ['normal', 'abnormal', null];
    for (let run = 0; run < 200; run++) {
      const seed0 = 1000 + run;
      let seed = seed0;
      const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
      let f = empty();
      const seen = new Map<string, string>();
      try {
        for (let step = 0; step < 15; step++) {
          const at = new Date(Date.UTC(2026, 1, 1, 0, run % 60, step, run)).toISOString();
          const test = (rand(2) ? fit : colonoscopy)(dates[rand(dates.length)], results[rand(results.length)]);
          const act = active(f);
          const pick = act[rand(Math.max(act.length, 1))];
          const op = rand(6);
          const before = f;
          const cBefore = scalars(before);
          if (op === 0) f = recordScreeningTest(f, test, at);
          else if (op === 1 && pick) f = correctScreeningTest(f, pick.id, test, at);
          else if (op === 2 && pick) f = retractScreeningTest(f, 'colorectal', pick.id, at);
          else if (op === 3) { f = saveRecordScreening(f, 'colorectal_result', results[rand(2)]!, at); continue; }
          else if (op === 4) { f = saveRecordScreening(f, 'colorectal_last_date', dates[rand(dates.length)], at); continue; }
          else { f = saveRecordScreening(f, 'colorectal_method', rand(2) ? 'fit_annual' : 'colonoscopy_10yr', at); continue; }
          // Idempotent: the same call again changes nothing.
          if (op === 0) expect(recordScreeningTest(f, test, at)).toBe(f);
          // A write that neither names the current row nor records a later (or same-month other-method) test leaves the scalars.
          const [cm, cd] = cBefore;
          const curRow = cm && cd ? active(before).find((r) => r.method === cm && r.date === cd) : undefined;
          const names = (op === 1 || op === 2) && curRow && pick.id === curRow.id;
          const later = op !== 2 && cm && cd && (test.date > cd || (test.date === cd && test.method !== cm));
          // A record or correction into the current slot under another result corrects the current row.
          const intoCurrent = op !== 2 && test.method === cm && test.date === cd;
          if (cm && cd && curRow && !names && !later && !intoCurrent) expect(f.screenings).toEqual(before.screenings);
          // The scalars' test has an active row.
          const [m, d] = scalars(f);
          if (m && d) expect(active(f).some((r) => r.method === m && r.date === d), 'the scalars\' test has a row').toBe(true);
          for (const r of f.screeningHistory) {
            const key = JSON.stringify({ ...r, status: 'x' });
            const was = seen.get(r.id);
            if (was) expect(key).toBe(was); else seen.set(r.id, key);
          }
          const slots = active(f).map((r) => `${r.method}|${r.date}`);
          expect(new Set(slots).size, 'one active row per slot').toBe(slots.length);
        }
        const g = recordScreeningTest(empty(), fit(dates[rand(dates.length)]), '2026-01-15T00:00:00.000Z');
        const mc = { deviceId: 'm', now: T5 };
        const fg = mergeFiles(f, g, mc), gf = mergeFiles(g, f, mc);
        const keyOf = (x: RoadmapFile) => JSON.stringify({ h: [...x.screeningHistory].sort((a, b) => a.id.localeCompare(b.id)), s: x.screenings });
        expect(keyOf(fg)).toBe(keyOf(gf));
        expect(keyOf(mergeFiles(fg, fg, mc))).toBe(keyOf(fg));
      } catch (e) {
        throw new Error(`seed ${seed0}: ${(e as Error).message}`);
      }
    }
  });
});
