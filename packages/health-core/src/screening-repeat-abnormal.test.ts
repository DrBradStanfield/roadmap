// US-07 AC1j (g): a follow-up from a month before the stored abnormal test does not count for that test. A read rule: nothing is written.
// Invented people. Every card and date is written by hand from the rule. January 2026: abnormal. March: its follow-up. December: a new abnormal test.
import { describe, expect, it } from 'vitest';
import { countedScreenings, fileScreeningRows } from './file-inputs';
import { screeningForm, screeningWrites } from './input-form';
import { mergeFiles } from './merge';
import { stampFields } from './merge-fields';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { recordReminderSchedule } from './record-reminders';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule, followupKinds } from './reminder-schedule';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory } from './screening-history';
import { screeningsToInputs } from './screening-inputs';

type Pairs = ReadonlyArray<readonly [string, string]>;
const NOW = new Date('2026-12-21T12:00:00Z'), at = (n: number) => new Date(Date.UTC(2026, 11, 20, 0, n)).toISOString();
const ROWS: Array<['breast' | 'cervical' | 'lung', string, string, 'female' | 'male', number, string]> = [
  ['breast', 'breast_frequency', 'annual', 'female', 1970, '[urgent] Organize diagnostic imaging/biopsy'], ['breast', 'breast_frequency', 'biennial', 'female', 1970, '[urgent] Organize diagnostic imaging/biopsy'],
  ['cervical', 'cervical_method', 'hpv_every_5yr', 'female', 1985, '[urgent] Organize colposcopy'], ['cervical', 'cervical_method', 'other', 'female', 1985, '[urgent] Organize colposcopy'],
  ['lung', 'lung_screening', 'annual_ldct', 'male', 1964, '[urgent] Organize follow-up imaging'],
];

describe.each(ROWS)('US-07 AC1j (g): %s on %s %s', (id, key, method, sex, born, organize) => {
  const person = (packs = '30', year = born): RoadmapFile => {
    const f = createEmptyFile({ deviceId: 'd', now: at(0) }), file: RoadmapFile = { ...f, profile: { ...f.profile, sex, birthYear: year, birthMonth: 1, heightCm: 170 } };
    return ([['lung_smoking_history', 'former_smoker'], ['lung_pack_years', packs]] as Pairs).reduce((g, [k, v]) => saveRecordScreening(g, k, v, at(0)), file);
  };
  const say = (f: RoadmapFile, n: number, ...pairs: Pairs) => pairs.reduce((g, [k, v]) => saveRecordScreening(g, `${id}_${k}`, v, at(n)), f);
  const first = (p = person(), status = 'completed', month = '2026-03') => say(saveRecordScreening(p, key, method, at(1)), 1, ['last_date', '2026-01'], ['result', 'abnormal'], ['followup_status', status], ['followup_date', month]);
  const second = (f = first()) => say(f, 5, ['last_date', '2026-12'], ['result', 'abnormal']);
  const own = (list: ReadonlyArray<{ id: string; priority: string; title: string }>) => list.filter((c) => c.id.startsWith(`screening-${id}`)).map((c) => `[${c.priority}] ${c.title}`);
  const full = (f: RoadmapFile) => own(computePlan(f, NOW).results.suggestions), mine = (f: RoadmapFile) => own(computeRecordPlan(f, NOW)!.suggestions);
  const due = (f: RoadmapFile, schedule: (f: RoadmapFile, now: Date) => ReturnType<typeof computeReminderSchedule> = computeReminderSchedule) => schedule(f, NOW).filter((i) => i.category === `screening_${id}`).map((i) => i.dueAt);
  const asked = (f: RoadmapFile) => screeningForm(2026 - born, sex, screeningsToInputs(fileScreeningRows(f.screenings), NOW)).flatMap((s) => s.groups).find((g) => g.id === id)!.fields
    .flatMap((x) => ('key' in x && /_(result|followup_status|followup_date)$/.test(x.key) ? [[x.key.replace(`${id}_`, ''), x.value]] : []));
  /** What every reader says while the follow-up of the test in `month` is open. */
  const open = (f: RoadmapFile, month = '2026-12') => {
    expect([full(f), mine(f), due(f), due(f, recordReminderSchedule), followupKinds(f, NOW)[`screening_${id}`]?.kind, asked(f)])
      .toEqual([[organize], [], [`${month}-01`], [], 'organize', [['result', 'abnormal'], ['followup_status', '']]]);
    const read = countedScreenings(f.screenings, f.screeningHistory) as unknown as Record<string, unknown>;
    expect([read[`${id}Result`], read[`${id}FollowupStatus`] || null, read[`${id}FollowupDate`] || null]).toEqual(['abnormal', null, null]);
  };

  it.each(['completed', 'scheduled'])('a new abnormal test after a follow-up %s in March, typed in the form or saved by an older app: every reader asks, and nothing stored is lost', (status) => {
    const before = first(person(), status), typed = second(before);
    const older = [['LastDate', '2026-12'], ['Result', 'abnormal']].reduce((f, [k, v], i) => ({ ...f, screenings: stampFields(f.screenings, { [`${id}${k}`]: v }, at(5 + i)) }), before);
    for (const f of [typed, older, mergeFiles(typed, before, { deviceId: 'm', now: at(9) }), mergeFiles(before, older, { deviceId: 'm', now: at(9) })]) {
      open(f);
      expect(f.screenings).toMatchObject({ [`${id}FollowupStatus`]: status, [`${id}FollowupDate`]: '2026-03' });
    }
  });
  it('a newer date alone, a test re-dated by Edit, and a month from before the test: asked too; put right, the follow-up counts again', () => {
    const edited = correctScreeningTest(first(), null, { screening: id, method, date: '2026-12', result: 'abnormal' }, at(5));
    open(say(first(), 5, ['last_date', '2026-12']));
    open(edited);
    open(first(person(), 'completed', '2025-12'), '2026-01');
    const back = correctScreeningTest(edited, screeningHistory(edited, id)[0].id, { screening: id, method, date: '2026-01', result: 'abnormal' }, at(6));
    expect([full(back), asked(back)]).toEqual([full(first()), [['result', 'abnormal'], ['followup_status', 'completed'], ['followup_date', '2026-03']]]);
  });
  it('the test\'s own month is not before it, and a normal or awaited result closes the follow-up as before', () => {
    expect([full(first(person(), 'completed', '2026-01'))[0], asked(first(person(), 'completed', '2026-01'))[1]]).toEqual([expect.stringMatching(/up to date$/), ['followup_status', 'completed']]);
    for (const result of ['normal', 'awaiting']) expect(full(say(first(), 5, ['last_date', '2026-12'], ['result', result]))).toEqual([expect.stringMatching(/^\[info\] .*up to date$/)]);
  });
  it('a new answer never takes over the earlier month, on the page or in the file', () => {
    const done = say(second(), 6, ['followup_status', 'completed']);
    expect([full(done), mine(done), asked(done)]).toEqual([[expect.stringContaining('[attention] Add your ')], method === 'other' ? [] : full(done), [['result', 'abnormal'], ['followup_status', 'completed'], ['followup_date', '']]]);
    for (const [answer, card] of [['scheduled', /follow-up scheduled$/], ['agreed_not_having', /decided with your doctor$/], ['not_organized', /^\[urgent\] Organize /]] as const) expect(full(say(second(), 6, ['followup_status', answer]))).toEqual([expect.stringMatching(card)]);
    // The page keeps its own answers between saves, so the blank month is one of the form's writes.
    expect(screeningWrites(screeningsToInputs(fileScreeningRows(second().screenings), NOW), `${id}_followup_status`, 'completed')).toEqual([[`${id}_followup_status`, 'completed'], [`${id}_followup_date`, '']]);
  });
  it('an answer that needs no month stays, also beside a month a merge left', () => {
    const f = say(second(), 6, ['followup_status', 'not_organized']), left = { ...f.screenings, [`${id}FollowupDate`]: '2026-03' } as unknown as RoadmapFile['screenings'];
    expect(countedScreenings(left, f.screeningHistory)).toMatchObject({ [`${id}FollowupStatus`]: 'not_organized', [`${id}FollowupDate`]: null });
  });
  it('beside a result that is not abnormal the stored answers read as they are', () => {
    const f = first(), left = { ...f.screenings, [`${id}LastDate`]: '2026-12', [`${id}Result`]: 'normal' } as unknown as RoadmapFile['screenings'];
    expect(countedScreenings(left, f.screeningHistory)).toBe(left);
  });
  it('the page\'s own answers, not yet saved, follow the same rule', () => {
    const rows = [[key, method], [`${id}_last_date`, '2026-12'], [`${id}_result`, 'abnormal'], [`${id}_followup_status`, 'completed'], [`${id}_followup_date`, '2026-03']].map(([screeningKey, value]) => ({ screeningKey, value }));
    const inputs = screeningsToInputs(rows, NOW) as Record<string, unknown>;
    expect([inputs[`${id}Result`], inputs[`${id}FollowupStatus`], inputs[`${id}FollowupDate`]]).toEqual(['abnormal', undefined, undefined]);
  });
  it('a new test added on the sheet, then removed: the first test and its own follow-up are back', () => {
    const added = recordScreeningTest(first(), { screening: id, method, date: '2026-12', result: 'abnormal' }, at(5)), gone = retractScreeningTest(added, id, screeningHistory(added, id)[0].id, at(6));
    expect(full(added)).toEqual([id === 'cervical' ? '[attention] Discuss your new cervical result' : organize]);
    // The month stays readable for the cervical proof alone.
    expect((countedScreenings(added.screenings, added.screeningHistory) as unknown as Record<string, unknown>)[`${id}FollowupDate`] ?? null).toBe(id === 'cervical' ? '2026-03' : null);
    expect([full(gone), asked(gone)[1]]).toEqual([full(first()), ['followup_status', 'completed']]);
  });
  it.runIf(id === 'lung')('below 20 pack-years and past 80 the full plan asks too', () => {
    for (const p of [person('10'), person('30', 1944)]) expect(full(second(first(p)))).toEqual([organize]);
  });
});
