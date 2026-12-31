// US-07 AC1j (g): a follow-up from a month before the stored abnormal test does not count for that test. A read rule: nothing is written.
// Invented people. Every card and date is written by hand from the rule. January 2026: abnormal. March: its follow-up. December: a new abnormal test.
import { describe, expect, it } from 'vitest';
import { countedScreenings, fileScreeningRows } from './file-inputs';
import { screeningForm, screeningWrites } from './input-form';
import { callTool } from './mcp-tools';
import { mergeFiles } from './merge';
import { stampFields } from './merge-fields';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { recordReminderSchedule } from './record-reminders';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule, followupKinds } from './reminder-schedule';
import { screeningBox, writeScreeningDates } from './upload-screening';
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
  const asked = (f: RoadmapFile) => screeningForm(2026 - born, sex, screeningsToInputs(fileScreeningRows(f.screenings, f.screeningHistory), NOW)).flatMap((s) => s.groups).find((g) => g.id === id)!.fields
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
  describe.each([['completed', /^\[attention\] Add your .* date$/], ['scheduled', /^\[info\] .*follow-up scheduled$/]] as const)('"%s" with no month, then a new abnormal test', (status, card) => {
    const later = (n: number) => new Date(Date.UTC(2026, 11, 20, 12, n)).toISOString(), join = (a: RoadmapFile, b: RoadmapFile) => mergeFiles(a, b, { deviceId: 'm', now: later(50) });
    const test = (date: string, result = 'abnormal') => ({ screening: id, method, date, result });
    const done = say(saveRecordScreening(person(), key, method, at(1)), 1, ['last_date', '2026-01'], ['result', 'abnormal'], ['followup_status', status]);
    const older = (f: RoadmapFile, changes: Record<string, string>, now: string) => ({ ...f, screenings: stampFields(f.screenings, Object.fromEntries(Object.entries(changes).map(([k, v]) => [`${id}${k}`, v])), now) });
    /** The answer counts for the test shown. */
    const counts = (f: RoadmapFile) => expect([full(f), asked(f)]).toEqual([[expect.stringMatching(card)], [['result', 'abnormal'], ['followup_status', status], ['followup_date', '']]]);

    it('a new test saved after it, by the form, the sheet or an older app: every reader asks, in both merge orders, and the answer stays in the file', () => {
      for (const f of [second(done), recordScreeningTest(done, test('2026-12'), at(5)), older(older(done, { LastDate: '2026-12' }, at(5)), { Result: 'abnormal' }, at(6)), older(done, { LastDate: '2026-12', Result: 'abnormal' }, at(5))]) {
        for (const g of [f, join(f, done), join(done, f)]) {
          open(g);
          expect(g.screenings).toMatchObject({ [`${id}FollowupStatus`]: status });
        }
      }
    });
    it('the date alone saved after it asks again: typed, as both forms save it, or a month corrected by Edit', () => {
      for (const f of [say(done, 5, ['last_date', '2026-12']), correctScreeningTest(done, null, test('2026-12'), at(5))]) for (const g of [f, join(f, done), join(done, f)]) open(g);
    });
    it('a follow-up month that is no month, such as 2026-13, reads as none: a new test asks again, the same month saved again does not', () => {
      const odd = older(done, { FollowupDate: '2026-13' }, at(2));
      counts(odd);
      for (const f of [second(odd), say(odd, 5, ['last_date', '2026-12']), recordScreeningTest(odd, test('2026-12'), at(5))]) for (const g of [f, join(f, odd), join(odd, f)]) open(g);
      counts(say(odd, 5, ['last_date', '2026-01']));
    });
    it('the result picked again, or the same month saved again, is no new test', () => {
      const dayed = say(older(done, { LastDate: '2026-01-15' }, at(1)), 2, ['followup_status', status]); // A letter gave the day.
      for (const f of [say(done, 5, ['result', 'abnormal']), say(done, 5, ['last_date', '2026-01']), correctScreeningTest(done, null, test('2026-01'), at(5)), say(dayed, 5, ['last_date', '2026-01'])]) counts(f);
      expect(say(dayed, 5, ['last_date', '2026-01']).screenings).toMatchObject({ [`${id}LastDate`]: '2026-01-15' });
    });
    it('the test\'s date can still be cleared', () => {
      const cleared = say(done, 5, ['last_date', '']);
      expect([cleared.screenings[`${id}LastDate`] || null, full(cleared).join()]).toEqual([null, expect.not.stringMatching(/up to date|overdue/)]);
    });
    it('without such an answer the same month saved again is a save as before: "Not having it" ends, and a merge knows who spoke last', () => {
      const agreed = say(say(done, 3, ['followup_status', 'agreed_not_having']), 5, ['last_date', '2026-01']);
      expect(full(agreed)).toEqual([organize]);
      const open1 = say(saveRecordScreening(person(), key, method, at(1)), 1, ['last_date', '2026-05'], ['result', 'abnormal']);
      const moved = say(open1, 4, ['last_date', '2025-05']), kept = say(open1, 6, ['last_date', '2026-05']);
      for (const f of [join(moved, kept), join(kept, moved)]) expect([f.screenings[`${id}LastDate`], full(f)]).toEqual(['2026-05', [organize]]);
    });
    it('an answer for the new test counts: given after it, in the same save, or beside the same test entered on a device that has not synced', () => {
      const answered = say(second(done), 6, ['followup_status', status]);
      for (const f of [answered, join(answered, second(done)), join(done, answered)]) counts(f);
      counts(older(done, { LastDate: '2026-12', Result: 'abnormal', FollowupStatus: status }, at(5)));
      const other = older(older(done, { LastDate: '2026-12' }, later(1)), { Result: 'abnormal' }, later(2)); // The same test, entered later, the answer not seen.
      for (const f of [join(answered, other), join(other, answered)]) counts(f);
    });
    it('clocks apart: a new test entered after reading an answer from a clock ahead is still after it, and the other way round', () => {
      const ahead = say(saveRecordScreening(person(), key, method, at(1)), 1, ['last_date', '2026-01'], ['result', 'abnormal']);
      const fast = saveRecordScreening(ahead, `${id}_followup_status`, status, later(30));
      for (const f of [second(fast), recordScreeningTest(fast, test('2026-12'), at(5))]) for (const g of [f, join(f, fast), join(fast, f)]) open(g);
      const typed = [['last_date', '2026-12'], ['result', 'abnormal']].reduce((f, [k, v]) => saveRecordScreening(f, `${id}_${k}`, v, later(30)), done);
      const reply = say(typed, 6, ['followup_status', status]);
      for (const f of [reply, join(reply, typed), join(typed, reply)]) counts(f);
    });
    it('Undo of a later test saves the first one again, and its own answer still counts', () => {
      const added = recordScreeningTest(done, test('2026-12'), at(5)), gone = retractScreeningTest(added, id, screeningHistory(added, id)[0].id, at(6));
      for (const f of [gone, join(gone, added), join(added, gone)]) {
        counts(f);
        expect(due(f)).toEqual([status === 'completed' ? '2027-01-01' : '2026-04-01']); // 12 or 3 months after January 2026.
      }
      open(recordScreeningTest(gone, test('2026-11'), at(7)), '2026-11');
      const rowed = say(recordScreeningTest(saveRecordScreening(person(), key, method, at(1)), test('2026-01'), at(1)), 2, ['followup_status', status]); // The first test added on the sheet too.
      const undo = (f: RoadmapFile, n: number) => retractScreeningTest(f, id, screeningHistory(f, id)[0].id, at(n));
      counts(undo(recordScreeningTest(rowed, test('2026-12'), at(5)), 6));
      open(say(recordScreeningTest(rowed, test('2026-12'), at(5)), 6, ['last_date', '2026-01']), '2026-01'); // December is not removed: no undo.
      // An older test added and removed is no undo: a date changed and put back is asked about.
      const past = recordScreeningTest(done, test('2025-10'), at(5)), back = retractScreeningTest(past, id, screeningHistory(past, id)[1].id, at(6));
      counts(back);
      open(say(back, 7, ['last_date', '2026-12'], ['last_date', '2026-01']), '2026-01');
      // Two new tests, the later one removed: what is left is still a new test.
      open(undo(recordScreeningTest(recordScreeningTest(rowed, test('2026-10'), at(5)), test('2026-12'), at(6)), 7), '2026-10');
    });
    it('equal times: the counter each save gets tells the order, and one save of all three counts', () => {
      const test2: Pairs = [['last_date', '2026-12'], ['result', 'abnormal']]; // The web page can save what waits within one millisecond.
      open(say(say(saveRecordScreening(person(), key, method, at(1)), 5, ['last_date', '2026-01'], ['result', 'abnormal'], ['followup_status', status]), 5, ...test2));
      counts(say(done, 5, ...test2, ['followup_status', status]));
      counts(older(done, { LastDate: '2026-12', Result: 'abnormal', FollowupStatus: status }, at(5)));
    });
    it('missing times (an app from before September 2026): the answer counts as before, a new test saved since is asked about, and its answer counts', () => {
      const { fieldStamps: _, ...bare } = say(done, 5, ['last_date', '2026-12']).screenings, old: RoadmapFile = { ...done, screenings: bare };
      counts(old);
      const next = say(old, 6, ['last_date', '2026-11'], ['result', 'abnormal']);
      open(next, '2026-11');
      counts(say(next, 7, ['followup_status', status]));
    });
    it('a time in the future: "Completed" from a clock ahead stays on the answer\'s side for a device that had not read it, a booking goes by its counter, and neither is "up to date"', () => {
      const first1 = say(saveRecordScreening(person(), key, method, at(1)), 1, ['last_date', '2026-01'], ['result', 'abnormal']), ahead = saveRecordScreening(first1, `${id}_followup_status`, status, '2027-06-01T00:00:00.000Z');
      const busy = [2, 3, 4].reduce((f, n) => saveRecordScreening(f, 'prostate_discussion', 'not_yet', at(n)), first1); // Its counter is higher, its time is not.
      for (const f of [first1, busy].flatMap((g) => [join(ahead, second(g)), join(second(g), ahead)])) {
        if (status === 'scheduled') open(f); else counts(f); // AC1j (xi)
        expect([...full(f), ...mine(f)].join()).not.toMatch(/up to date/);
        open(say(f, 9, ['last_date', '2026-11'], ['result', 'abnormal']), '2026-11'); // Once read, any new test is after it.
      }
    });
    it('after an undo the iPhone reminder and read_record keep the first test\'s own answer too', () => {
      const added = recordScreeningTest(done, test('2026-12'), at(5)), gone = retractScreeningTest(added, id, screeningHistory(added, id)[0].id, at(6));
      expect(due(gone, recordReminderSchedule)).toEqual(status === 'completed' ? ['2027-01-01'] : []); // 12 months after January 2026.
      expect(JSON.parse(callTool('read_record', {}, { file: gone, now: NOW.toISOString() }).text!).screenings).toMatchObject({ [`${id}FollowupStatus`]: status });
    });
    it('a later test of another screening, removed, is no undo here', () => {
      const rowed = say(recordScreeningTest(saveRecordScreening(person(), key, method, at(1)), test('2026-01'), at(1)), 2, ['followup_status', status]);
      const other = recordScreeningTest(rowed, { screening: 'colorectal', method: 'fit_annual', date: '2026-12', result: 'normal' }, at(5)), gone = retractScreeningTest(other, 'colorectal', screeningHistory(other, 'colorectal')[0].id, at(6));
      open(say(gone, 7, ['last_date', '2026-12'], ['last_date', '2026-01']), '2026-01');
    });
    it('a new answer for the new test beats a month another device gave for the first one', () => {
      const elsewhere = say(done, 3, ['followup_date', '2026-03']), answered = say(second(done), 6, ['followup_status', status]);
      for (const f of [join(answered, elsewhere), join(elsewhere, answered)]) counts(f);
    });
  });
  describe('"Completed" with no month and letters', () => {
    const test = (date: string) => ({ screening: id, method, date, result: 'abnormal' });
    it.runIf(id !== 'cervical')('a letter: a normal one changes nothing first, and a later abnormal one is still taken after the new test', () => {
      const scan = id === 'breast' ? 'mammogram' : 'ct', two = method === 'biennial', start = ([['last_date', '2023-01'], ['result', 'abnormal'], ['followup_status', 'completed']] as Pairs).reduce((f, [k, v]) => saveRecordScreening(f, `${id}_${k}`, v, at(1)), saveRecordScreening(person(), key, method, at(1)));
      const letter = (f: RoadmapFile, date: string, result: string, n: number) => writeScreeningDates(f, [{ key: `${id}_last_date`, date, ticked: true, scan, result }], at(n));
      const kept = letter(start, two ? '2025-02-10' : '2024-02-10', 'normal', 3);
      expect(kept).toMatchObject({ written: 0, file: start });
      const typed = say(start, 5, ['last_date', '2025-03'], ['result', 'abnormal']);
      // The review of 737e34398 found this card lost: a normal letter, then the new abnormal test typed (the date alone, as the forms save it, or both) or added on the sheet.
      for (const f of [typed, say(start, 5, ['last_date', '2025-03']), recordScreeningTest(start, test('2025-03'), at(5))]) {
        open(f, '2025-03');
        // Next due: 12 months after March 2025. Every two years: 24, which is past today.
        const day = two ? '2027-03-10' : '2026-03-10', now = two ? '2027-03-12T12:00:00.000Z' : at(8);
        const box = (answered: string) => screeningBox({ screeningType: id, scanType: scan }, { title: '', day, month: null }, undefined, true, { age: 2026 - born, sex }, f, now, answered);
        expect(box('abnormal')).toMatchObject({ result: 'abnormal', hint: '' });
        expect(box('normal')).toMatchObject({ hint: expect.stringMatching(/^This letter does not change your screening answers\./) });
        const save = (result: string) => writeScreeningDates(f, [{ key: `${id}_last_date`, date: day, ticked: true, scan, result }], now);
        expect(save('normal')).toMatchObject({ written: 0, file: f });
        const taken = save('abnormal').file, on = new Date(now);
        expect([taken.screenings[`${id}LastDate`], computeReminderSchedule(taken, on).filter((i) => i.category === `screening_${id}`).map((i) => i.dueAt), own(computePlan(taken, on).results.suggestions)]).toEqual([day, [`${day.slice(0, 7)}-01`], [organize]]);
      }
    });
  });
  it.runIf(id === 'lung')('below 20 pack-years and past 80 the full plan asks too', () => {
    for (const p of [person('10'), person('30', 1944)]) expect(full(second(first(p)))).toEqual([organize]);
  });
});
