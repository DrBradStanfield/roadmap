// US-07 AC1j (g): a new abnormal breast or lung result starts the follow-up again, as for colorectal (Brad 2026-12-23).
// Cervical and bone density keep a completed follow-up. Synthetic people. January 2026: abnormal. March: its follow-up is done. December: a new abnormal test.
// "form" answers the shared questions (web page and iPhone); "add test" is the iPhone's add-a-test sheet.
import { describe, expect, it } from 'vitest';
import { fileScreeningRows } from './file-inputs';
import { screeningForm, screeningWrites } from './input-form';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule, followupKinds } from './reminder-schedule';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory } from './screening-history';
import { screeningsToInputs } from './screening-inputs';
import { chainKeys, ruleOf } from './screening-rules';
import { writeScreeningDates } from './upload-screening';

const NOW = new Date('2026-12-21T12:00:00Z'), [JAN, MAR, DEC] = ['2026-01-20T12:00:00.000Z', '2026-03-20T12:00:00.000Z', '2026-12-20T12:00:00.000Z'];

const ROWS = [
  { id: 'colorectal', sex: 'male', born: 1970, method: ['colorectal_method', 'fit_annual'], bad: 'abnormal', restarts: true, card: '[urgent] Organize colonoscopy' },
  { id: 'breast', sex: 'female', born: 1970, method: ['breast_frequency', 'annual'], bad: 'abnormal', restarts: true, card: '[urgent] Organize diagnostic imaging/biopsy' },
  { id: 'lung', sex: 'male', born: 1960, method: ['lung_screening', 'annual_ldct'], bad: 'abnormal', restarts: true, card: '[urgent] Organize follow-up imaging' },
  { id: 'cervical', sex: 'female', born: 1985, method: ['cervical_method', 'hpv_every_5yr'], bad: 'abnormal', restarts: false, card: '[info] Cervical screening up to date' },
  { id: 'dexa', sex: 'female', born: 1955, method: ['dexa_screening', 'dexa_scan'], bad: 'osteoporosis', restarts: false, card: '[info] DEXA screening up to date' },
] as const;
type Row = (typeof ROWS)[number];
const RESTARTS = ROWS.filter((r) => r.restarts), KEEPS = ROWS.filter((r) => !r.restarts);

type Pairs = ReadonlyArray<readonly [string, string]>;
const answer = (file: RoadmapFile, pairs: Pairs, at: string) => pairs.reduce((f, [key, value]) => saveRecordScreening(f, key, value, at), file);
function followedUp(r: Row, born: number = r.born, packYears = '30'): RoadmapFile {
  const empty = createEmptyFile({ deviceId: 'repeat-abnormal', now: JAN });
  const file: RoadmapFile = { ...empty, profile: { ...empty.profile, sex: r.sex, birthYear: born, birthMonth: 1, heightCm: 170 } };
  const first = answer(file, [...(r.id === 'lung' ? [['lung_smoking_history', 'current_smoker'], ['lung_pack_years', packYears]] as const : []), r.method, [`${r.id}_last_date`, '2026-01'], [`${r.id}_result`, r.bad]], JAN);
  return answer(first, [[`${r.id}_followup_status`, 'completed'], [`${r.id}_followup_date`, '2026-03']], MAR);
}
const newDate = (r: Row, file = followedUp(r), month = '2026-12') => answer(file, [[`${r.id}_last_date`, month]], DEC);
const byForm = (r: Row, file = followedUp(r), month = '2026-12') => answer(newDate(r, file, month), [[`${r.id}_result`, r.bad]], DEC);
const test = (r: Row, date: string, result: string = r.bad) => ({ screening: r.id, method: r.method[1], date, result });
const byAddTest = (r: Row) => recordScreeningTest(followedUp(r), test(r, '2026-12'), DEC);

const scr = (file: RoadmapFile) => screeningsToInputs(fileScreeningRows(file.screenings), NOW);
const own = (r: Row) => (s: { id: string }) => s.id.startsWith(`screening-${r.id}`);
const fullPlan = (r: Row, file: RoadmapFile) => computePlan(file, NOW).results.suggestions.filter(own(r)).map((s) => `[${s.priority}] ${s.title}`);
const recordPlan = (r: Row, file: RoadmapFile, now = NOW) => computeRecordPlan(file, now)!.suggestions.filter(own(r)).map((s) => s.title);
const emailDue = (r: Row, file: RoadmapFile) => computeReminderSchedule(file, NOW).find((i) => i.category === `screening_${r.id}`)?.dueAt;
const phoneKind = (r: Row, file: RoadmapFile) => followupKinds(file, NOW)[`screening_${r.id}`]?.kind;
/** The follow-up part of the form, [key, value, min]. */
const asked = (r: Row, file: RoadmapFile) => screeningForm(2026 - r.born, r.sex, scr(file)).flatMap((s) => s.groups.flatMap((g) => g.fields))
  .flatMap((f) => ('key' in f && chainKeys(ruleOf(r.id)).slice(0, 3).includes(f.key) ? [[f.key.replace(`${r.id}_`, ''), 'value' in f ? f.value : '', 'min' in f ? f.min : undefined]] : []));
/** Whether the form offers "Not having it (agreed with my doctor)" (AC1l): never over a completed follow-up. */
const offersNotHaving = (r: Row, file: RoadmapFile) => screeningForm(2026 - r.born, r.sex, scr(file)).flatMap((s) => s.groups.flatMap((g) => g.fields))
  .some((f) => f.kind === 'choice' && f.key === `${r.id}_followup_status` && f.options.some((o) => o.value === 'agreed_not_having'));
const shownInHistory = (r: Row, file: RoadmapFile) => screeningHistory(file, r.id).find((e) => e.current)?.result;

describe.each(RESTARTS)('US-07 AC1j (g): $id, a new abnormal result after a completed follow-up', (r) => {
  it.each([['form', byForm], ['add test', byAddTest]] as const)('%s: every reader starts the follow-up again, with no "overdue" on the web page and iPhone 13 months after the old one', (_, save) => {
    const file = save(r);
    expect([fullPlan(r, file), recordPlan(r, file), emailDue(r, file), phoneKind(r, file), asked(r, file), shownInHistory(r, file)]).toEqual([[r.card], [], '2026-12-01', 'organize', [['result', 'abnormal', undefined], ['followup_status', '', undefined]], 'abnormal']);
    expect([offersNotHaving(r, followedUp(r)), offersNotHaving(r, file)]).toEqual([false, true]);
    expect(recordPlan(r, answer(followedUp(r), [[`${r.id}_last_date`, '2027-04'], [`${r.id}_result`, 'abnormal']], '2027-04-20T12:00:00.000Z'), new Date('2027-04-21T12:00:00Z'))).toEqual([]);
  });
  it('a date write clears nothing: the form and the history ask the result again, the plan keeps the stored answers', () => {
    const file = newDate(r);
    expect([asked(r, file), shownInHistory(r, file), fullPlan(r, file), emailDue(r, file), phoneKind(r, file)]).toEqual([[['result', '', undefined]], null, fullPlan(r, followedUp(r)), r.id === 'colorectal' ? '2029-03-01' : '2027-03-01', undefined]); // counted from the March follow-up
  });
  it('the same month, or a follow-up with no date, keeps the follow-up, and its date is offered from the last test\'s month', () => {
    expect(asked(r, followedUp(r))[2]).toEqual(['followup_date', '2026-03', '2026-01']);
    for (const file of [newDate(r, followedUp(r), '2026-03'), newDate(r, answer(followedUp(r), [[`${r.id}_followup_date`, '']], MAR))]) {
      expect([asked(r, file)[0], screeningWrites(scr(file), `${r.id}_result`, 'abnormal')]).toEqual([['result', 'abnormal', undefined], [[`${r.id}_result`, 'abnormal']]]);
    }
  });
  it('after "Not having it (agreed with my doctor)", a new abnormal result or a date alone asks for follow-up again, a normal result does not', () => {
    const agreed = answer(followedUp(r), [[`${r.id}_followup_status`, 'agreed_not_having']], MAR), dated = newDate(r, agreed);
    expect(fullPlan(r, agreed)).toEqual([expect.stringMatching(/^\[info\] .*: decided with your doctor$/)]);
    for (const file of [byForm(r, agreed), recordScreeningTest(agreed, test(r, '2026-12'), DEC), dated]) expect([fullPlan(r, file), recordPlan(r, file), emailDue(r, file), phoneKind(r, file), asked(r, file)[1]]).toEqual([[r.card], [], '2026-12-01', 'organize', ['followup_status', '', undefined]]);
    for (const file of [recordScreeningTest(agreed, test(r, '2026-12', 'normal'), DEC), answer(dated, [[`${r.id}_result`, 'normal']], DEC)]) expect([fullPlan(r, file), asked(r, file)]).toEqual([[expect.stringContaining('up to date')], [['result', 'normal', undefined]]]);
  });
  it('adding or correcting an older test leaves the follow-up; the current test corrected past it is asked again, its row holding the stored result (colorectal: none)', () => {
    const moved = correctScreeningTest(followedUp(r), null, test(r, '2026-12'), DEC), older = recordScreeningTest(followedUp(r), test(r, '2024-05'), DEC), id = screeningHistory(older, r.id).find((e) => e.date === '2024-05')!.id;
    for (const file of [older, correctScreeningTest(older, id, test(r, '2024-06'), DEC)]) expect(asked(r, file)[1]).toEqual(['followup_status', 'completed', undefined]);
    expect([asked(r, moved), moved.screeningHistory.at(-1)!.result]).toEqual([[['result', '', undefined]], r.id === 'colorectal' ? null : 'abnormal']);
  });
  // The row holds the stored result while the form and the latest test show it blank. Colorectal logs it blank (US-77 AC10b).
  it.runIf(r.id !== 'colorectal').each<[string, (f: RoadmapFile) => RoadmapFile]>([
    ['a result an older app stored beside the old follow-up', (f) => answer(byForm(r, f, '2026-11'), [[`${r.id}_followup_status`, 'completed'], [`${r.id}_followup_date`, '2026-03']], DEC)],
    ['a date typed in the form', (f) => newDate(r, f, '2026-11')],
    ['a date from an upload where none was stored', (f) => writeScreeningDates(answer(f, [[`${r.id}_last_date`, '']], MAR), [{ key: `${r.id}_last_date`, date: '2026-11-10', ticked: true, scan: undefined, result: null }], DEC).file],
    ['a test corrected past its follow-up', (f) => correctScreeningTest(f, null, test(r, '2026-11'), DEC)],
  ])('%s, then a normal test added and removed before the result is answered: every reader shows the urgent card', (_, make) => {
    const file = make(followedUp(r)), later = recordScreeningTest(file, test(r, '2026-12', 'normal'), DEC), list = (f: RoadmapFile) => screeningHistory(f, r.id).slice(0, 2).map((e) => e.result);
    expect([asked(r, file), list(file)[0], fullPlan(r, file), list(later)]).toEqual([[['result', '', undefined]], null, fullPlan(r, followedUp(r)), ['normal', 'abnormal']]);
    const back = retractScreeningTest(later, r.id, screeningHistory(later, r.id)[0].id, DEC);
    expect([fullPlan(r, back), recordPlan(r, back), emailDue(r, back), phoneKind(r, back), asked(r, back), list(back)[0]]).toEqual([[r.card], [], '2026-11-01', 'organize', [['result', 'abnormal', undefined], ['followup_status', '', undefined]], 'abnormal']);
  });
});

describe('US-07 AC1f, AC1g: a new abnormal low-dose CT outside the routine gate', () => {
  it.each([['below 20 pack-years', 1960, '10'], ['past 80', 1944, '30']] as const)('%s: the follow-up starts again', (_, born, packYears) => {
    const r = ROWS.find((x) => x.id === 'lung')!, done = followedUp(r, born, packYears);
    expect([fullPlan(r, done)[0] === r.card, fullPlan(r, byForm(r, done)), emailDue(r, byForm(r, done))]).toEqual([false, [r.card], '2026-12-01']);
  });
});

describe.each(KEEPS)('US-07 AC1j (g): $id, a repeat result keeps a completed follow-up (pin)', (r) => {
  it.each([['form', byForm], ['add test', byAddTest]] as const)('%s: nothing is cleared or asked again, and the follow-up date has no minimum', (_, save) => {
    const file = save(r);
    expect([asked(r, file), fullPlan(r, file), phoneKind(r, file), shownInHistory(r, file)]).toEqual([[['result', r.bad, undefined], ['followup_status', 'completed', undefined], ['followup_date', '2026-03', undefined]], [r.card], undefined, r.bad]);
  });
});
