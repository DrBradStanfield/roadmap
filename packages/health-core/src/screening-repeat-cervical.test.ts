// US-07 AC1o (Brad 2026-12-25): a separate, later abnormal cervical test, added after a completed follow-up of an earlier abnormal one, asks the
// person to discuss it. Only the add-a-test sheet says a test is separate. Everything else starts the follow-up again with the urgent card.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { SUGGESTION_EVIDENCE } from './evidence';
import { fileScreeningRows } from './file-inputs';
import { screeningForm } from './input-form';
import { mergeFiles } from './merge';
import { stampFields } from './merge-fields';
import { computePlan } from './plan';
import { recordReminderSchedule } from './record-reminders';
import { computeRecordPlan } from './record-plan';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule } from './reminder-schedule';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory } from './screening-history';
import { screeningsToInputs } from './screening-inputs';
import { writeScreeningDates } from './upload-screening';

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
const byAdding = (file = followed(), n = 5, date = '2026-12', method = 'hpv_every_5yr') => recordScreeningTest(file, { screening: 'cervical', method, date, result: 'abnormal' }, at(n));

const mine = (s: { id: string }) => s.id.startsWith('screening-cervical');
const cards = (f: RoadmapFile) => computePlan(f, NOW).results.suggestions.filter(mine).map((s) => `${s.priority}: ${s.title}`);
const due = (f: RoadmapFile, schedule: (f: RoadmapFile, now: Date) => ReturnType<typeof computeReminderSchedule> = computeReminderSchedule) => schedule(f, NOW).filter((i) => i.category === 'screening_cervical').map((i) => i.dueAt);
const asked = (f: RoadmapFile, age = 41) => Object.fromEntries(screeningForm(age, 'female', screeningsToInputs(fileScreeningRows(f.screenings), NOW)).flatMap((s) => s.groups)
  .filter((g) => g.id === 'cervical').flatMap((g) => g.fields).flatMap((x) => (x.kind === 'choice' || x.kind === 'month' ? [[x.key.replace('cervical_', ''), x.value]] : [])));
const DISCUSS = 'attention: Discuss your new cervical result', ADD_DATE = 'attention: Add your colposcopy date', ORGANIZE = 'urgent: Organize colposcopy', UP_TO_DATE = 'info: Cervical screening up to date', DECIDED = 'info: Colposcopy: decided with your doctor';

describe.each([
  ['hpv_self_every_3yr', 'follow-up cervical test', 'a positive self-collected HPV test', '2029-04-01'],
  ['cotest_every_5yr', 'colposcopy', 'an abnormal co-test result', '2031-04-01'],
])('US-07 AC1 Change 11: %s', (method, followup, finding, next) => {
  const test = (age: number, result: string) => say(person(age), 1, ['method', method], ['last_date', '2026-04'], ['result', result]);

  it('uses the same routine month on both schedules', () => {
    const file = test(41, 'normal');
    expect([due(file), due(file, recordReminderSchedule)]).toEqual([[next], [next]]);
  });

  it('counts My health and the reminders from a late follow-up, as the plan does (Brad 2027-01-02)', () => {
    const last = method === 'hpv_self_every_3yr' ? '2023-04' : '2021-04';
    const file = say(person(), 1, ['method', method], ['last_date', last], ['result', 'abnormal'],
      ['followup_status', 'completed'], ['followup_date', '2026-03']);
    expect([cards(file), due(file), due(file, recordReminderSchedule)]).toEqual([[UP_TO_DATE], ['2027-03-01'], ['2027-03-01']]);
    expect(computeRecordPlan(file, NOW)?.suggestions.filter(mine)).toMatchObject([{ title: 'Cervical screening up to date' }]);
  });

  it.each([41, 66])('keeps the follow-up through completion at %i', (age) => {
    const file = test(age, 'abnormal');
    expect(computePlan(file, NOW).results.suggestions.filter(mine)).toMatchObject([{
      title: `Organize ${followup}`, priority: 'urgent',
      description: `Your screening showed ${finding}. Please organize a ${followup} with your doctor.`,
    }]);
    const booked = say(file, 2, ['followup_status', 'scheduled'], ['followup_date', '2026-07']);
    expect(computePlan(booked, NOW).results.suggestions.filter(mine)).toMatchObject([{
      title: 'Cervical follow-up scheduled', description: `Your ${followup} is scheduled. Keep your appointment.`,
    }]);
    const done = say(booked, 3, ['followup_status', 'completed']);
    expect([cards(done), due(done)]).toEqual([[UP_TO_DATE], ['2027-07-01']]);
  });
});

describe('US-07 AC1o: a new abnormal cervical result after an earlier follow-up', () => {
  it.each([['hpv_every_5yr', 'HPV'], ['hpv_self_every_3yr', 'self-collected HPV'], ['cotest_every_5yr', 'co-test'], ['pap_every_3yr', 'Pap'], ['other', 'cervical screening']])('%s: the approved words, with the test\'s own name', (method, name) => {
    const file = byAdding(say(followed(), 2, ['method', method]), 5, '2026-12', method);
    expect(computePlan(file, NOW).results.suggestions.filter(mine)).toMatchObject([{ id: 'screening-cervical-followup', priority: 'attention', title: 'Discuss your new cervical result',
      description: `You recorded an abnormal ${name} result after your last follow-up. The next step can depend on this result and on your earlier ones, so it may differ from last time. Discuss with your doctor.` }]);
  });
  it.each<[string, (f: RoadmapFile) => RoadmapFile, Pairs, string]>([
    ['added as a test, after a completed follow-up', byAdding, DONE, DISCUSS], ['typed in the form, after a completed follow-up', byForm, DONE, ORGANIZE],
    ['added as a test, after one only scheduled', byAdding, [['followup_status', 'scheduled'], ['followup_date', '2025-03']], ORGANIZE],
  ])('%s: the card, the web email due at the new test\'s month, and nothing on My health or the iPhone', (_, save, before, card) => {
    const file = save(followed(person(), before)), record = computeRecordPlan(file, NOW)!.suggestions.filter(mine);
    expect([cards(file), due(file), record, due(file, recordReminderSchedule)]).toEqual([[card], ['2026-12-01'], [], []]);
    expect(asked(file)).toEqual({ method: 'hpv_every_5yr', last_date: '2026-12', result: 'abnormal', followup_status: '' });
    expect(file.screenings).toMatchObject({ cervicalFollowupStatus: before[0][1], cervicalFollowupDate: '2025-03' }); // Nothing stored is lost.
    const chat = JSON.stringify(buildChatContextJson(chatContextOf({ heightCm: 170, birthYear: 1985, sex: 'female' }, 'si', [], fileScreeningRows(file.screenings, file.screeningHistory), [])));
    expect(['Discuss your new cervical result', 'Organize colposcopy', 'up to date'].map((t) => chat.includes(t))).toEqual([card === DISCUSS, card === ORGANIZE, false]);
  });
  it.each([[24, []], [25, [DISCUSS]], [65, [DISCUSS]], [66, [DISCUSS]], [90, [DISCUSS]]] as const)('at %i', (age, want) => {
    const file = byAdding(followed(person(age)));
    expect([cards(file), due(file)]).toEqual([want, want.length ? ['2026-12-01'] : []]);
    const ended = say(file, 6, ['followup_status', 'agreed_not_having']);
    expect([cards(ended), due(ended)]).toEqual([want.length ? [DECIDED] : [], age === 25 || age === 65 ? ['2031-12-01'] : []]);
  });
  it.each(['male', 'none'] as const)('sex %s: no card and no reminder', (sex) => {
    expect([cards, due].map((read) => read(byAdding(followed(person(41, sex)))))).toEqual([[], []]);
  });
  it.each<[string, Pairs, string[], string[]]>([
    ['"Not yet organized"', [['followup_status', 'not_organized']], [ORGANIZE], ['2026-12-01']],
    ['"Not yet organized", then "Select..."', [['followup_status', 'not_organized'], ['followup_status', '']], [ORGANIZE], ['2026-12-01']],
    ['"Not having it"', [['followup_status', 'agreed_not_having']], [DECIDED], ['2031-12-01']],
    ['"Not having it", then "Not yet organized"', [['followup_status', 'agreed_not_having'], ['followup_status', 'not_organized']], [ORGANIZE], ['2026-12-01']],
    ['"Not having it", then a later abnormal test', [['followup_status', 'agreed_not_having'], ['last_date', '2026-12-20'], ['result', 'abnormal']], [ORGANIZE], ['2026-12-01']],
    ['a follow-up scheduled', [['followup_status', 'scheduled'], ['followup_date', '2027-02']], ['info: Cervical follow-up scheduled'], ['2027-03-01']],
    ['a follow-up completed, no month', [['followup_status', 'completed']], [ADD_DATE], ['2027-12-01']],
    ['a follow-up completed, dated', [['followup_status', 'completed'], ['followup_date', '2026-12']], [UP_TO_DATE], ['2027-12-01']],
    ['a normal result', [['result', 'normal']], [UP_TO_DATE], ['2031-12-01']],
    ['results awaited', [['result', 'awaiting']], [UP_TO_DATE], ['2031-12-01']],
    ['another method', [['method', 'pap_every_3yr']], [ORGANIZE], ['2026-12-01']],
  ])('then %s', (_, next, card, date) => {
    const file = next.reduce((f, pair, i) => say(f, 6 + i, pair), byAdding());
    expect([cards(file), due(file)]).toEqual([card, date]);
  });
  it('choosing "Scheduled" or "Completed" drops the old follow-up date, which its question does not show', () => {
    for (const status of ['scheduled', 'completed']) for (const from of [byAdding(), say(byAdding(), 6, ['followup_status', 'agreed_not_having'])]) {
      expect(asked(say(from, 7, ['followup_status', status]))).toMatchObject({ followup_status: status, followup_date: '' });
    }
  });
  it('a newer date alone, and a colposcopy month from before the test: urgent, never "Discuss"', () => {
    const history = say(person(), 1, FIRST[0], ['last_date', '2026-12'], FIRST[2], ...DONE);
    for (const f of [say(followed(), 5, ['last_date', '2026-12']), history]) expect([asked(f), cards(f)]).toEqual([{ method: 'hpv_every_5yr', last_date: '2026-12', result: 'abnormal', followup_status: '' }, [ORGANIZE]]);
  });
  it('a first abnormal result, one in the follow-up\'s own month, and one after an undated follow-up keep today\'s cards', () => {
    expect(cards(say(person(), 1, ...FIRST))).toEqual([ORGANIZE]);
    expect([cards(byForm(followed(), '2025-03')), asked(byForm(followed(), '2025-03')).followup_status]).toEqual([cards(followed()), 'completed']);
    expect(cards(byForm(followed(person(), [DONE[0]])))).toEqual([ORGANIZE]); // No month: the new test was saved after the answer.
    expect(cards(byForm(say(followed(), 3, ['result', 'normal'])))).toEqual([ORGANIZE]);
  });
  it('colorectal keeps its own rule: a merged follow-up date with no status asks the result again and shows its urgent card', () => {
    const file = person(50); file.screenings = { ...file.screenings, colorectalMethod: 'fit_annual', colorectalLastDate: '2026-12', colorectalResult: 'abnormal', colorectalFollowupDate: '2025-03' };
    expect(computePlan(file, NOW).results.suggestions.filter((x) => x.id.startsWith('screening-colorectal')).map((x) => x.title)).toEqual(['Organize colonoscopy']);
    expect(screeningHistory(file, 'colorectal')[0].result).toBeNull();
  });
  it('a record with no write times: a follow-up date with no status never softens the urgent card', () => {
    const { fieldStamps: _, ...screenings } = byAdding().screenings;
    expect(cards({ ...byAdding(), screenings })).toEqual([ORGANIZE]);
  });
  it('two devices: the new result and an answer given elsewhere merge the same way in both orders', () => {
    const base = followed(), merged = (a: RoadmapFile, b: RoadmapFile) => {
      const [x, y] = [mergeFiles(a, b, { deviceId: 'm', now: at(30) }), mergeFiles(b, a, { deviceId: 'm', now: at(30) })];
      expect([cards(y), due(y), asked(y)]).toEqual([cards(x), due(x), asked(x)]);
      return cards(x);
    };
    const older = say(say(base, 2, ['followup_status', 'scheduled'], ['followup_date', '2025-04']), 3, ['followup_status', 'completed'], ['followup_date', '2025-04']);
    expect(merged(byForm(base), older)).toEqual([ORGANIZE]);
    expect(merged(byAdding(base), older)).toEqual([DISCUSS]);
    // A follow-up answered on one device never turns the other's first, unorganized result into a second one.
    const first = say(person(), 1, ...FIRST);
    expect(merged(say(first, 9, ['last_date', '2026-08'], ['followup_status', 'not_organized']), say(first, 5, ...DONE))).toEqual([ORGANIZE]);
    const booked = say(byForm(base), 8, ['followup_status', 'scheduled'], ['followup_date', '2027-02']);
    expect(merged(booked, say(byForm(base), 7, ['followup_status', 'not_organized']))).toEqual(['info: Cervical follow-up scheduled']);
    expect(merged(say(byForm(base), 6, ['followup_status', 'agreed_not_having']), byForm(base, '2026-11', 9))).toEqual([ORGANIZE]);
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
      expect([cards(file), asked(file).followup_date, file.screenings.cervicalFollowupDate || null]).toEqual([[ADD_DATE], '', null]);
    });
    it('the other answer\'s own write blanks it in the file', () => {
      const blank = join(done, no('', say(first, 4, ['result', ''])));
      expect([held, blank].map((f) => [f.screenings.cervicalFollowupDate, asked(f).followup_date])).toEqual([[null, undefined], [null, undefined]]);
    });
    it('a first test already later than that follow-up: the same result saved again, or a later abnormal test, stays urgent', () => {
      const one = say(first, 2, ['last_date', '2025-06']), file = join(say(one, 5, ...DONE), no('not_organized', one));
      expect([file, say(file, 9, ['result', 'abnormal']), byForm(file, '2026-12', 9)].map(cards)).toEqual([[ORGANIZE], [ORGANIZE], [ORGANIZE]]);
    });
    it('stays hidden after an abnormal result for an earlier month: "Completed" asks for its own month, and a later date alone stays urgent', () => {
      const file = say(held, 9, ['last_date', '2025-02'], ['result', 'abnormal']);
      expect([asked(say(file, 10, ['followup_status', 'completed'])).followup_date, cards(say(file, 10, ['last_date', '2026-12']))]).toEqual(['', [ORGANIZE]]);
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
    expect([asked(moved).result, cards(moved)]).toEqual(['abnormal', [ORGANIZE]]);
    expect([cards(later), cards(retractScreeningTest(later, 'cervical', screeningHistory(later, 'cervical')[0].id, at(7)))]).toEqual([[UP_TO_DATE], [ORGANIZE]]);
  });
  // Uncertain means urgent. Each history is written out by hand; `join` syncs two devices in one order or the other.
  describe.each([0, 1])('only a proven second test is discussed, merge order %i', (swap) => {
    const join = (a: RoadmapFile, b: RoadmapFile, n = 30) => mergeFiles(swap ? b : a, swap ? a : b, { deviceId: 'm', now: at(n) });
    const idle = (f: RoadmapFile) => saveRecordScreening(f, 'prostate_discussion', 'not_yet', at(20)); // A second device, busy elsewhere.
    const one = say(person(), 1, ['method', 'hpv_every_5yr'], ['last_date', '2026-03'], ['result', 'abnormal']);
    const jan = say(person(), 1, ['method', 'hpv_every_5yr'], ['last_date', '2026-01'], ['result', 'abnormal'], ['followup_status', 'completed'], ['followup_date', '2026-03']);
    const row = (f: RoadmapFile, month: string) => screeningHistory(f, 'cervical').find((e) => e.date === month)!.id;
    const test = (date: string, result = 'abnormal') => ({ screening: 'cervical' as const, method: 'hpv_every_5yr', date, result });

    it('a real second test, also once synced; "Not yet organized" is then urgent', () => {
      const file = byAdding(jan, 5, '2026-08');
      for (const f of [file, join(file, jan), join(file, idle(say(person(), 1)))]) expect([cards(f), cards(say(f, 40, ['followup_status', 'not_organized']))]).toEqual([[DISCUSS], [ORGANIZE]]);
    });
    it.each(['completed', 'scheduled'])('the first abnormal result ever, its follow-up "%s" with a month typed before the test: urgent', (status) => {
      const typed = say(one, 2, ['followup_status', status], ['followup_date', '2025-12']);
      for (const f of [typed, join(typed, one), say(typed, 3, ['result', 'abnormal']), recordScreeningTest(typed, test('2026-03'), at(3)), byAdding(typed, 3, '2026-08')]) expect(cards(f)).toEqual([ORGANIZE]);
    });
    // The kinds found among invented histories, one test each. Main shows the urgent card for every one.
    it('re-dated by Edit to after its own follow-up: urgent', () => {
      const edited = correctScreeningTest(jan, null, test('2026-11'), at(5));
      for (const f of [edited, join(edited, jan), recordScreeningTest(edited, test('2026-11'), at(6))]) expect(cards(f)).toEqual([ORGANIZE]);
    });
    it('a new date typed over the old one in the form, then "Abnormal": urgent', () => {
      for (const f of [byForm(jan, '2026-11'), join(byForm(jan, '2026-11'), jan)]) expect(cards(f)).toEqual([ORGANIZE]);
    });
    it('an older test re-dated by Edit: urgent', () => { const f = recordScreeningTest(jan, test('2025-06'), at(2)); expect(cards(correctScreeningTest(f, row(f, '2025-06'), test('2026-08'), at(6)))).toEqual([ORGANIZE]); });
    it('a second test whose month another device had changed: urgent, because the row saved with the result is of another month', () => {
      const held = say(recordScreeningTest(say(person(), 1, ['method', 'hpv_every_5yr']), test('2026-01'), at(1)), 1, ['followup_status', 'completed'], ['followup_date', '2026-03']);
      const aug = say(held, 3, ['last_date', '2026-08'], ['result', 'abnormal']), moved = say(aug, 5, ['last_date', '2026-11']);
      const added = recordScreeningTest(aug, { ...test('2026-08'), method: 'pap_every_3yr' }, at(7));
      expect(cards(added)).toEqual([DISCUSS]);
      for (const f of [mergeFiles(added, moved, { deviceId: 'm', now: at(9) }), mergeFiles(moved, added, { deviceId: 'm', now: at(9) })]) expect([asked(f).last_date, cards(f)]).toEqual(['2026-11', [ORGANIZE]]);
    });
    it('a real second test that is re-dated later: urgent', () => {
      const added = byAdding(jan, 5, '2026-08');
      for (const f of [say(added, 6, ['last_date', '2026-10']), say(added, 6, ['last_date', '2026-10'], ['last_date', '2026-08']), correctScreeningTest(added, row(added, '2026-08'), test('2026-10'), at(6)), join(added, say(jan, 7, ['last_date', '2026-10']))]) expect(cards(f)).toEqual([ORGANIZE]);
    });
    it('the first test removed, re-dated or set to normal, here or on a device that had not seen the second: urgent', () => {
      const listed = recordScreeningTest(jan, test('2024-05', 'normal'), at(2)), id = row(listed, '2026-01'), added = byAdding(listed, 5, '2026-08');
      const changes = [(f: RoadmapFile, n: number) => retractScreeningTest(f, 'cervical', id, at(n)), (f: RoadmapFile, n: number) => correctScreeningTest(f, id, test('2026-04'), at(n)), (f: RoadmapFile, n: number) => correctScreeningTest(f, id, test('2026-01', 'normal'), at(n))];
      expect(cards(added)).toEqual([DISCUSS]);
      for (const change of changes) for (const f of [change(added, 6), join(added, change(listed, 4))]) expect(cards(f)).toEqual([ORGANIZE]);
    });
    it('the same second test typed on one device and added on the other, or its result given again: urgent', () => {
      const added = byAdding(jan, 5, '2026-08');
      for (const f of [join(added, byForm(jan, '2026-08', 7)), say(join(added, jan), 31, ['result', 'abnormal'])]) expect(cards(f)).toEqual([ORGANIZE]);
    });
    it('an older app adds the second test beside the first follow-up: urgent at once', () => {
      // The older app writes each answer alone and clears nothing.
      const older = [['cervicalLastDate', '2026-08'], ['cervicalResult', 'abnormal']].reduce((f, [k, v], i) => ({ ...f, screenings: stampFields(f.screenings, { [k]: v }, at(5 + i)) }), jan);
      for (const f of [older, join(older, jan)]) expect([asked(f).result, cards(f)]).toEqual(['abnormal', [ORGANIZE]]);
      expect(cards(join(older, byAdding(jan, 4, '2026-08')))).not.toContain(DISCUSS);
    });
    it('a letter never makes a second test: it is not taken over an abnormal result', () => {
      const box = [{ key: 'cervical_last_date', date: '2026-08-10', ticked: true, scan: 'other', result: 'abnormal' }] as const;
      expect(writeScreeningDates(jan, box, at(5))).toMatchObject({ file: jan, written: 0 });
      const undated = writeScreeningDates(say(jan, 4, ['last_date', '']), box, at(5)).file;
      expect(cards(undated)).not.toContain(DISCUSS);
      expect(cards(say(undated, 6, ['result', 'abnormal']))).toEqual([ORGANIZE]);
    });
  });
  it('the algorithm carries the rule, and the reason says nothing about it', () => {
    const doc = readFileSync(`${__dirname}/../../../health_roadmap_algorithm.md`, 'utf8'), { reason, references } = SUGGESTION_EVIDENCE['screening-cervical'];
    for (const text of ['Discuss your new cervical result', 'so it may differ from last time. Discuss with your doctor.', 'a separate, later abnormal test']) expect(doc.includes(text), text).toBe(true);
    expect([reason.endsWith('so the plan keeps an abnormal result\'s follow-up past 65.'), references.some((r) => r.label.startsWith('Perkins'))]).toEqual([true, false]);
  });
});
