// US-07 AC1o (Brad 2026-12-25): an abnormal cervical result after an earlier follow-up asks the person to discuss it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { SUGGESTION_EVIDENCE } from './evidence';
import { fileScreeningRows } from './file-inputs';
import { screeningForm } from './input-form';
import { mergeFiles } from './merge';
import { computePlan } from './plan';
import { recordReminderSchedule } from './record-reminders';
import { computeRecordPlan } from './record-plan';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule } from './reminder-schedule';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory } from './screening-history';
import { screeningsToInputs } from './screening-inputs';

const NOW = new Date('2026-12-21T12:00:00Z');
const at = (n: number) => new Date(Date.UTC(2026, 11, 20, 0, n)).toISOString();
type Pairs = ReadonlyArray<readonly [string, string]>;
const say = (file: RoadmapFile, n: number, ...pairs: Pairs) => pairs.reduce((f, [k, v]) => saveRecordScreening(f, `cervical_${k}`, v, at(n)), file);
const person = (age = 41, sex: 'female' | 'male' | 'none' = 'female'): RoadmapFile => {
  const f = createEmptyFile({ deviceId: 'd', now: at(0) });
  return { ...f, profile: { ...f.profile, ...(sex === 'none' ? {} : { sex }), birthYear: 2026 - age, birthMonth: 1, heightCm: 170 } };
};
const FIRST: Pairs = [['method', 'hpv_every_5yr'], ['last_date', '2025-01'], ['result', 'abnormal']];
const DONE: Pairs = [['followup_status', 'completed'], ['followup_date', '2025-03']];
const followed = (file = person(), done = DONE) => say(file, 1, ...FIRST, ...done);
const byForm = (file = followed(), month = '2026-12', n = 5) => say(file, n, ['last_date', month], ['result', 'abnormal']);
const byAdding = (file = followed(), n = 5) => recordScreeningTest(file, { screening: 'cervical', method: 'hpv_every_5yr', date: '2026-12', result: 'abnormal' }, at(n));

const mine = (s: { id: string }) => s.id.startsWith('screening-cervical');
const cards = (f: RoadmapFile) => computePlan(f, NOW).results.suggestions.filter(mine).map((s) => `${s.priority}: ${s.title}`);
const due = (f: RoadmapFile, schedule: (f: RoadmapFile, now: Date) => ReturnType<typeof computeReminderSchedule> = computeReminderSchedule) => schedule(f, NOW).filter((i) => i.category === 'screening_cervical').map((i) => i.dueAt);
const asked = (f: RoadmapFile, age = 41) => Object.fromEntries(screeningForm(age, 'female', screeningsToInputs(fileScreeningRows(f.screenings), NOW)).flatMap((s) => s.groups)
  .filter((g) => g.id === 'cervical').flatMap((g) => g.fields).flatMap((x) => (x.kind === 'choice' || x.kind === 'month' ? [[x.key.replace('cervical_', ''), x.value]] : [])));
const DISCUSS = 'attention: Discuss your new cervical result', ADD_DATE = 'attention: Add your colposcopy date', ORGANIZE = 'urgent: Organize colposcopy', UP_TO_DATE = 'info: Cervical screening up to date', DECIDED = 'info: Colposcopy: decided with your doctor';

describe('US-07 AC1o: a new abnormal cervical result after an earlier follow-up', () => {
  it.each([['hpv_every_5yr', 'HPV'], ['pap_every_3yr', 'Pap'], ['other', 'cervical screening']])('%s: the approved words, with the test\'s own name', (method, name) => {
    const file = byForm(say(followed(), 2, ['method', method]));
    expect(computePlan(file, NOW).results.suggestions.filter(mine)).toMatchObject([{ id: 'screening-cervical-followup', priority: 'attention', title: 'Discuss your new cervical result',
      description: `You recorded an abnormal ${name} result after your last follow-up was completed. The next step can depend on this result and on your earlier ones, so it may differ from last time. Discuss with your doctor.` }]);
  });
  it.each<[string, (f: RoadmapFile) => RoadmapFile, Pairs]>([
    ['typed in the form, after a completed follow-up', byForm, DONE], ['added as a test, after a completed follow-up', byAdding, DONE],
    ['typed in the form, after one only scheduled', byForm, [['followup_status', 'scheduled'], ['followup_date', '2025-03']]],
  ])('%s: the card, the web email due at the new test\'s month, and nothing on My health or the iPhone', (_, save, before) => {
    const file = save(followed(person(), before)), record = computeRecordPlan(file, NOW)!.suggestions.filter(mine);
    expect([cards(file), due(file), record, due(file, recordReminderSchedule)]).toEqual([[DISCUSS], ['2026-12-01'], [], []]);
    expect(asked(file)).toEqual({ method: 'hpv_every_5yr', last_date: '2026-12', result: 'abnormal', followup_status: '' });
    expect(file.screenings).toMatchObject({ cervicalFollowupStatus: '', cervicalFollowupDate: '2025-03' });
    const chat = JSON.stringify(buildChatContextJson(chatContextOf({ heightCm: 170, birthYear: 1985, sex: 'female' }, 'si', [], fileScreeningRows(file.screenings), [])));
    expect(['Discuss your new cervical result', 'Organize colposcopy', 'up to date'].map((t) => chat.includes(t))).toEqual([true, false, false]);
  });
  it.each([[24, []], [25, [DISCUSS]], [65, [DISCUSS]], [66, [DISCUSS]], [90, [DISCUSS]]] as const)('at %i', (age, want) => {
    const file = byForm(followed(person(age)));
    expect([cards(file), due(file)]).toEqual([want, want.length ? ['2026-12-01'] : []]);
    const ended = say(file, 6, ['followup_status', 'agreed_not_having']);
    expect([cards(ended), due(ended)]).toEqual([want.length ? [DECIDED] : [], age === 25 || age === 65 ? ['2031-12-01'] : []]);
  });
  it.each(['male', 'none'] as const)('sex %s: no card and no reminder', (sex) => {
    expect([cards, due].map((read) => read(byForm(followed(person(41, sex)))))).toEqual([[], []]);
  });
  it.each<[string, Pairs, string[], string[]]>([
    ['"Not yet organized"', [['followup_status', 'not_organized']], [DISCUSS], ['2026-12-01']],
    ['"Not yet organized", then "Select..."', [['followup_status', 'not_organized'], ['followup_status', '']], [DISCUSS], ['2026-12-01']],
    ['"Not having it"', [['followup_status', 'agreed_not_having']], [DECIDED], ['2031-12-01']],
    ['"Not having it", then "Not yet organized"', [['followup_status', 'agreed_not_having'], ['followup_status', 'not_organized']], [DISCUSS], ['2026-12-01']],
    ['"Not having it", then a later abnormal test', [['followup_status', 'agreed_not_having'], ['last_date', '2026-12-20'], ['result', 'abnormal']], [DISCUSS], ['2026-12-01']],
    ['a follow-up scheduled', [['followup_status', 'scheduled'], ['followup_date', '2027-02']], ['info: Cervical follow-up scheduled'], ['2027-03-01']],
    ['a follow-up completed, no month', [['followup_status', 'completed']], [ADD_DATE], ['2027-12-01']],
    ['a follow-up completed, dated', [['followup_status', 'completed'], ['followup_date', '2026-12']], [UP_TO_DATE], ['2027-12-01']],
    ['a normal result', [['result', 'normal']], [UP_TO_DATE], ['2031-12-01']],
    ['results awaited', [['result', 'awaiting']], [UP_TO_DATE], ['2031-12-01']],
    ['another method', [['method', 'pap_every_3yr']], [DISCUSS], ['2026-12-01']],
  ])('then %s', (_, next, card, date) => {
    const file = next.reduce((f, pair, i) => say(f, 6 + i, pair), byForm());
    expect([cards(file), due(file)]).toEqual([card, date]);
  });
  it('choosing "Scheduled" or "Completed" drops the old follow-up date, which its question does not show', () => {
    for (const status of ['scheduled', 'completed']) for (const from of [byForm(), say(byForm(), 6, ['followup_status', 'agreed_not_having'])]) {
      expect(asked(say(from, 7, ['followup_status', status]))).toMatchObject({ followup_status: status, followup_date: '' });
    }
  });
  it('a date alone moves no card: the form asks the result again, also when an earlier colposcopy is entered after the test', () => {
    const dated = say(followed(), 5, ['last_date', '2026-12']);
    expect([asked(dated), cards(dated), due(dated)]).toEqual([{ method: 'hpv_every_5yr', last_date: '2026-12', result: '' }, cards(followed()), due(followed())]);
    const history = say(person(), 1, FIRST[0], ['last_date', '2026-12'], FIRST[2], ...DONE);
    expect([asked(history).result, cards(say(history, 5, ['result', 'abnormal']))]).toEqual(['', [DISCUSS]]);
  });
  it('a first abnormal result, one in the follow-up\'s own month, and one after an undated follow-up keep today\'s cards', () => {
    expect(cards(say(person(), 1, ...FIRST))).toEqual([ORGANIZE]);
    expect([cards(byForm(followed(), '2025-03')), asked(byForm(followed(), '2025-03')).followup_status]).toEqual([cards(followed()), 'completed']);
    expect(cards(byForm(followed(person(), [DONE[0]])))).toEqual([ADD_DATE]);
    expect(cards(byForm(say(followed(), 3, ['result', 'normal'])))).toEqual([ORGANIZE]);
  });
  it('colorectal keeps its own rule: a merged follow-up date with no status asks the result again and shows its urgent card', () => {
    const file = person(50); file.screenings = { ...file.screenings, colorectalMethod: 'fit_annual', colorectalLastDate: '2026-12', colorectalResult: 'abnormal', colorectalFollowupDate: '2025-03' };
    expect(computePlan(file, NOW).results.suggestions.filter((x) => x.id.startsWith('screening-colorectal')).map((x) => x.title)).toEqual(['Organize colonoscopy']);
    expect(screeningHistory(file, 'colorectal')[0].result).toBeNull();
  });
  it('a record with no write times: a follow-up date with no status never softens the urgent card', () => {
    const { fieldStamps: _, ...screenings } = byForm().screenings;
    expect(cards({ ...byForm(), screenings })).toEqual([ORGANIZE]);
  });
  it('two devices: the new result and an answer given elsewhere merge the same way in both orders', () => {
    const base = followed(), merged = (a: RoadmapFile, b: RoadmapFile) => {
      const [x, y] = [mergeFiles(a, b, { deviceId: 'm', now: at(30) }), mergeFiles(b, a, { deviceId: 'm', now: at(30) })];
      expect([cards(y), due(y), asked(y)]).toEqual([cards(x), due(x), asked(x)]);
      return cards(x);
    };
    const older = say(say(base, 2, ['followup_status', 'scheduled'], ['followup_date', '2025-04']), 3, ['followup_status', 'completed'], ['followup_date', '2025-04']);
    expect(merged(byForm(base), older)).toEqual([DISCUSS]);
    expect(merged(byAdding(base), older)).toEqual([DISCUSS]);
    // A follow-up answered on one device never turns the other's first, unorganized result into a second one.
    const first = say(person(), 1, ...FIRST);
    expect(merged(say(first, 9, ['last_date', '2026-08'], ['followup_status', 'not_organized']), say(first, 5, ...DONE))).toEqual([ORGANIZE]);
    const booked = say(byForm(base), 8, ['followup_status', 'scheduled'], ['followup_date', '2027-02']);
    expect(merged(booked, say(byForm(base), 7, ['followup_status', 'not_organized']))).toEqual(['info: Cervical follow-up scheduled']);
    expect(merged(say(byForm(base), 6, ['followup_status', 'agreed_not_having']), byForm(base, '2026-11', 9))).toEqual([DISCUSS]);
  });
  // A follow-up date countedScreenings hides must be cleared in the file, or a later answer makes it count again.
  describe.each([0, 1])('a follow-up date another device brought, merge order %i', (swap) => {
    const join = (a: RoadmapFile, b: RoadmapFile) => mergeFiles(swap ? b : a, swap ? a : b, { deviceId: 'm', now: at(8) });
    const first = say(person(), 1, ...FIRST), done = say(first, 5, ...DONE), no = (answer: string, f = first) => say(f, 6, ['followup_status', answer]), held = join(done, no('not_organized'));
    it.each(['not_organized', 'agreed_not_having'].flatMap((a) => ['normal', 'awaiting', ''].map((b) => [a, b])))('%s, then a "%s" result, before or after the sync, then abnormal: urgent', (answer, between) => {
      const close = (f: RoadmapFile) => say(f, 7, ['last_date', '2026-02'], ['result', between]);
      for (const file of [close(join(done, no(answer))), join(done, close(no(answer)))]) expect(cards(byForm(file, '2026-12', 9))).toEqual([ORGANIZE]);
    });
    it.each(['pap_every_3yr', 'other', 'hpv_every_5yr'].flatMap((m) => [['not_organized', ''], ['not_organized', 'agreed_not_having'], ['agreed_not_having', 'not_organized']].map((x) => [m, ...x])))('%s, one abnormal result, a month only scheduled: "%s", "%s", then Completed asks for the month', (method, before, after) => {
      const one = say(person(), 1, ['method', method], ['last_date', '2022-01'], ['result', 'abnormal']);
      const file = say(join(say(one, 5, ['followup_status', 'scheduled'], ['followup_date', '2026-03']), no(before, one)), 9, ['followup_status', after], ['followup_status', 'completed']);
      expect([cards(file), asked(file).followup_date, file.screenings.cervicalFollowupDate]).toEqual([[ADD_DATE], '', null]);
    });
    it('the result set to normal, and the method set back to "Select..." beside a blank result, clear it in the file', () => {
      const blank = join(done, no('', say(first, 4, ['result', ''])));
      expect([held, say(held, 9, ['result', 'normal']), blank, say(blank, 9, ['method', ''])].map((f) => f.screenings.cervicalFollowupDate || null)).toEqual(['2025-03', null, '2025-03', null]);
    });
    it('a first test already later than that follow-up: the same result saved again, or a later abnormal test, stays urgent', () => {
      const one = say(first, 2, ['last_date', '2025-06']), file = join(say(one, 5, ...DONE), no('not_organized', one));
      expect([file, say(file, 9, ['result', 'abnormal']), byForm(file, '2026-12', 9)].map(cards)).toEqual([[ORGANIZE], [ORGANIZE], [ORGANIZE]]);
    });
    it('an abnormal result for a month before that follow-up leaves its date; a later date alone then stays urgent', () => {
      const file = say(held, 9, ['last_date', '2025-02'], ['result', 'abnormal']);
      expect([asked(say(file, 10, ['followup_status', 'completed'])).followup_date, cards(say(file, 10, ['last_date', '2026-12']))]).toEqual(['2025-03', [ORGANIZE]]);
    });
    it('a normal result another device wrote before it saw the follow-up: the next abnormal result is a first one again', () => {
      const file = join(say(first, 6, ...DONE), say(first, 5, ['last_date', '2026-02'], ['result', 'normal']));
      expect(file.screenings).toMatchObject({ cervicalResult: 'normal', cervicalFollowupStatus: 'completed' });
      expect([cards(byForm(file, '2026-12', 9)), cards(byAdding(file, 9))]).toEqual([[ORGANIZE], [ORGANIZE]]);
    });
    it.each([['no date', first, 'not_organized', '2026-12'], ['a hidden date', held, 'not_organized', '2026-12'], ['a second result', byForm(), 'scheduled', '2026-12-20']])('from %s, clearing adds no write, so an older "Not having it" does not count for a test it never saw', (_, file, before, day) => {
      expect(cards(join(say(file, 20, ['followup_status', before], ['followup_status', 'agreed_not_having']), byForm(file, day, 10)))).toEqual([ORGANIZE]);
    });
  });
  it('a date alone, then a normal test added and removed: the stored abnormal result and its urgent card come back', () => {
    const later = recordScreeningTest(say(followed(), 5, ['last_date', '2026-11']), { screening: 'cervical', method: 'hpv_every_5yr', date: '2026-12', result: 'normal' }, at(6));
    const moved = correctScreeningTest(followed(), null, { screening: 'cervical', method: 'hpv_every_5yr', date: '2026-12', result: 'abnormal' }, at(6));
    expect([asked(moved).result, moved.screeningHistory.filter((r) => r.status === 'active').map((r) => r.result)]).toEqual(['', ['abnormal']]);
    expect([cards(later), cards(retractScreeningTest(later, 'cervical', screeningHistory(later, 'cervical')[0].id, at(7)))]).toEqual([[UP_TO_DATE], [ORGANIZE]]);
  });
  it('the algorithm and the reason carry the rule and its source', () => {
    const doc = readFileSync(`${__dirname}/../../../health_roadmap_algorithm.md`, 'utf8'), { reason, references } = SUGGESTION_EVIDENCE['screening-cervical'];
    for (const text of ['Discuss your new cervical result', 'so it may differ from last time. Discuss with your doctor.']) expect(doc.includes(text), text).toBe(true);
    expect(reason).toContain('After an abnormal result that follows an earlier follow-up, the next step depends on the new result and on past ones.');
    expect(references.map((r) => r.url)).toContain('https://doi.org/10.1097/LGT.0000000000000525');
  });
});
