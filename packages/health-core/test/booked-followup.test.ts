// US-07 AC1j (xi): a follow-up marked "Scheduled" is about one test. It counts for a test when its month is not before that test's month,
// or, with no month, when it was given for that test. All five screenings. Invented people; every card and date is written by hand.
import { describe, expect, it } from 'vitest';
import { applyEdit } from '../../../ios/engine/my-data';
import { phoneReminders } from '../../../ios/engine/reminders';
import { fileScreeningRows, screeningFieldName } from '../src/file-inputs';
import { screeningForm, screeningWrites } from '../src/input-form';
import { callTool } from '../src/mcp-tools';
import { mergeFiles } from '../src/merge';
import { migrateFile } from '../src/migrate';
import { computePlan } from '../src/plan';
import { saveRecordScreening } from '../src/record-writes';
import { computeReminderSchedule, followupKinds } from '../src/reminder-schedule';
import { createEmptyFile, type RoadmapFile } from '../src/roadmap-file';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory } from '../src/screening-history';
import { screeningsToInputs } from '../src/screening-inputs';
import { setScreening } from '../src/state-edits';
import { writeScreeningDates } from '../src/upload-screening';

type Id = 'colorectal' | 'breast' | 'cervical' | 'lung' | 'dexa';
type Pairs = ReadonlyArray<readonly [string, string]>;
const NOW = new Date('2026-12-21T12:00:00Z'), at = (n: number) => new Date(Date.UTC(2026, 11, 20, 0, n)).toISOString();
const OPTS = { deviceId: 'm', now: '2026-12-21T00:00:00.000Z' };
const ROWS: Array<[Id, string, string, string, 'female' | 'male', number, string, string]> = [
  ['colorectal', 'colorectal_method', 'fit_annual', 'abnormal', 'male', 1970, '[urgent] Organize colonoscopy', '[info] Colorectal follow-up scheduled'],
  ['colorectal', 'colorectal_method', 'colonoscopy_10yr', 'abnormal', 'male', 1970, '[urgent] Organize repeat colonoscopy', '[info] Colorectal follow-up scheduled'],
  ['breast', 'breast_frequency', 'annual', 'abnormal', 'female', 1970, '[urgent] Organize diagnostic imaging/biopsy', '[info] Breast follow-up scheduled'],
  ['cervical', 'cervical_method', 'hpv_every_5yr', 'abnormal', 'female', 1985, '[urgent] Organize colposcopy', '[info] Cervical follow-up scheduled'],
  ['lung', 'lung_screening', 'annual_ldct', 'abnormal', 'male', 1964, '[urgent] Organize follow-up imaging', '[info] Lung follow-up scheduled'],
  ['dexa', 'dexa_screening', 'dexa_scan', 'osteoporosis', 'female', 1960, '[urgent] Organize treatment review', '[info] DEXA follow-up scheduled'],
];

describe.each(ROWS)('US-07 AC1j (xi): a booked follow-up, %s on %s %s', (id, key, method, bad, sex, born, organize, booked) => {
  const k = (name: string) => `${id}_${name}`;
  const say = (f: RoadmapFile, n: number, ...pairs: Pairs) => pairs.reduce((g, [name, v]) => saveRecordScreening(g, k(name), v, at(n)), f);
  const person = (): RoadmapFile => {
    const f = createEmptyFile({ deviceId: 'd', now: at(0) });
    return ([['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30'], [key, method]] as Pairs)
      .reduce((g, [q, v]) => saveRecordScreening(g, q, v, at(0)), { ...f, profile: { ...f.profile, sex, birthYear: born, birthMonth: 1, heightCm: 170 } } as RoadmapFile);
  };
  const tested = () => say(person(), 1, ['last_date', '2026-01'], ['result', bad]);
  const book = (f: RoadmapFile, n: number, month = '') => say(f, n, ['followup_status', 'scheduled'], ...(month ? [['followup_date', month] as const] : []));
  const other = (f: RoadmapFile, n: number) => saveRecordScreening(f, 'endometrial_discussion', n % 2 ? 'discussed' : 'not_yet', at(n));
  const inputs = (f: RoadmapFile) => screeningsToInputs(fileScreeningRows(f.screenings, f.screeningHistory), NOW);
  const card = (f: RoadmapFile) => computePlan(f, NOW).results.suggestions.filter((c) => c.id.startsWith(`screening-${id}`)).map((c) => `[${c.priority}] ${c.title}`);
  const due = (f: RoadmapFile) => computeReminderSchedule(f, NOW).filter((i) => i.category === `screening_${id}`).map((i) => i.dueAt);
  const asked = (f: RoadmapFile) => screeningForm(2026 - born, sex, inputs(f)).flatMap((s) => s.groups).find((g) => g.id === id)!.fields
    .flatMap((x) => ('key' in x && /_(result|followup_status|followup_date)$/.test(x.key) ? [[x.key.replace(`${id}_`, ''), x.value]] : []));
  const read = (f: RoadmapFile) => (JSON.parse(callTool('read_record', {}, { file: f, now: NOW.toISOString() }).text!).screenings as Record<string, string>)[screeningFieldName(k('followup_status'))] || null;
  const join = (a: RoadmapFile, b: RoadmapFile) => [mergeFiles(a, b, OPTS), mergeFiles(b, a, OPTS)].map((f) => migrateFile(JSON.parse(JSON.stringify(f)), OPTS));

  const field = (g: RoadmapFile, name: string) => g.screenings[screeningFieldName(k(name))] || null;
  // Bowel, a booking from an earlier month still in the file: the form asks the result again, and saving it ends that booking (AC1j (g)).
  const asks = (f: RoadmapFile, month = '2026-12') => expect([card(f), due(f), followupKinds(f, NOW)[`screening_${id}`]?.kind, asked(f), read(f)])
    .toEqual([[organize], [`${month}-01`], 'organize', id === 'colorectal' && field(f, 'followup_date') ? [['result', '']] : [['result', bad], ['followup_status', '']], null]);
  const counts = (f: RoadmapFile, month = '', checkin = '2027-03-01') => {
    expect([card(f), due(f), followupKinds(f, NOW)[`screening_${id}`]?.kind, asked(f), read(f)])
      .toEqual([[booked], [checkin], 'checkin', [['result', bad], ['followup_status', 'scheduled'], ['followup_date', month]], 'scheduled']);
    expect(phoneReminders(f, NOW).upcoming.filter((i) => i.category === `screening_${id}`)).toEqual([]);
  };

  // Each way a new test in December 2026 is saved. The page's rows go through its own writes, the phone's through its edit door.
  const phone = (f: RoadmapFile, n: number, edits: Array<Parameters<typeof applyEdit>[1]>) => edits.reduce((g, edit) => {
    const done = applyEdit(g, edit, at(n));
    if (!done.ok) throw new Error(`${JSON.stringify(edit)}: ${done.message}`);
    return done.file;
  }, f);
  const page = (g: RoadmapFile, q: string, v: string, n: number) => screeningWrites(inputs(g), q, v).reduce((h, [w, value]) => setScreening(h, w, value, at(n)), g);
  // A list that already shows the answer sends nothing when it is picked again.
  const typed = (f: RoadmapFile, send: (g: RoadmapFile, q: string, v: string) => RoadmapFile, pairs: Pairs) => pairs.reduce((g, [q, v]) =>
    (asked(g).some(([name, value]) => k(name) === q && value === v) ? g : send(g, q, v)), f);
  const newTest: Pairs = [[k('last_date'), '2026-12'], [k('result'), bad]];
  const WAYS: Record<string, (f: RoadmapFile, n: number) => RoadmapFile> = {
    'the web form': (f, n) => typed(f, (g, q, v) => page(g, q, v, n), newTest),
    'the date alone': (f, n) => say(f, n, ['last_date', '2026-12']),
    'the phone form': (f, n) => typed(f, (g, key, value) => phone(g, n, [{ kind: 'screening', key, value }]), newTest),
    'the phone\'s add-a-test sheet': (f, n) => phone(f, n, [{ kind: 'screeningTest', screening: id, method, date: '2026-12', result: bad }]),
    'Edit of the test': (f, n) => correctScreeningTest(f, null, { screening: id, method, date: '2026-12', result: bad }, at(n)),
  };

  describe.each(Object.keys(WAYS))('a new test by %s', (way) => {
    // Bowel only: saving an abnormal result ends a follow-up from an earlier month in the file too (AC1j (g)). The date alone, or an edit that keeps the result, saves none.
    const ends = id === 'colorectal' && !['the date alone', 'Edit of the test'].includes(way);
    it('a month before the test, or no month, asks again; the test\'s own month or a later one counts', () => {
      for (const month of ['2026-03', '']) {
        const before = book(tested(), 2, month), f = WAYS[way](before, 5);
        for (const g of [f, ...join(f, before)]) {
          asks(g);
          expect([field(g, 'followup_status'), field(g, 'followup_date')]).toEqual(ends && month ? [null, null] : ['scheduled', month || null]);
        }
      }
      for (const month of ['2026-12', '2027-02']) {
        const before = book(tested(), 2, month), f = WAYS[way](before, 5);
        for (const g of [f, ...join(f, before)]) counts(g, month);
      }
    });
    it('a booking made for the new test counts, with no month or its own, and never takes over the earlier one', () => {
      for (const month of ['2026-03', '']) {
        const f = WAYS[way](book(tested(), 2, month), 5);
        counts(book(f, 6));
        counts(book(f, 6, '2027-01'), '2027-01');
        counts(book(say(f, 6, ['followup_status', 'not_organized']), 7));
        if (id !== 'dexa' && !(id === 'colorectal' && field(f, 'followup_date'))) expect(asked(say(f, 6, ['followup_status', 'completed']))).toContainEqual(['followup_date', '']);
        for (const g of join(book(f, 6), f)) counts(g);
      }
    });
  });

  it('one test and a booking: no other save asks again', () => {
    for (const month of ['', '2026-03']) {
      let f = book(tested(), 2, month);
      const steps: Array<(g: RoadmapFile, n: number) => RoadmapFile> = [
        other, (g, n) => say(g, n, ['last_date', '2026-01']), (g, n) => say(g, n, ['result', bad]), (g) => migrateFile(JSON.parse(JSON.stringify(g)), OPTS),
        (g, n) => saveRecordScreening(g, key, method, at(n)), (g, n) => recordScreeningTest(g, { screening: id, method, date: '2025-06', result: 'normal' }, at(n)), (g) => join(g, tested())[0],
      ];
      steps.forEach((step, i) => { f = step(f, 10 + i); counts(f, month, '2026-04-01'); });
    }
  });
  it('the test\'s month put right: a booked month that is not before it still counts; with no month it is asked once', () => {
    counts(say(book(tested(), 2, '2027-02'), 5, ['last_date', '2025-12']), '2027-02', '2026-03-01');
    counts(say(book(tested(), 2, '2026-03'), 5, ['last_date', '2026-02']), '2026-03', '2026-05-01');
    const f = say(book(tested(), 2), 5, ['last_date', '2026-02']);
    asks(f, '2026-02');
    counts(book(f, 6), '', '2026-05-01');
  });
  if (id === 'colorectal') it('an abnormal result answered in the form ends the earlier booking, so correcting the test\'s month does not bring it back', () => {
    for (const way of ['the web form', 'the phone form']) asks(say(WAYS[way](book(tested(), 2, '2026-03'), 5), 6, ['last_date', '2026-03']), '2026-03');
  });
  if (id === 'dexa') it('"Completed" after a booking that no longer counts keeps the stored month', () => {
    const f = say(WAYS['the web form'](book(tested(), 2, '2026-03'), 5), 6, ['followup_status', 'completed']);
    expect([field(f, 'followup_status'), field(f, 'followup_date'), due(f)]).toEqual(['completed', '2026-03', ['2027-03-01']]);
  });
  it('"Scheduled" picked for a newer test after a "Completed" is shown at once', () => {
    for (const way of ['the web form', 'the phone form', 'the phone\'s add-a-test sheet']) for (const month of ['2026-03', '']) {
      const done = say(tested(), 2, ['followup_status', 'completed'], ...(month ? [['followup_date', month] as const] : []));
      counts(book(WAYS[way](done, 5), 6));
    }
  });
  it('a new test added and removed: the first test\'s booking is back', () => {
    for (const month of id === 'colorectal' ? [''] : ['', '2026-03']) { // bowel's own rule ends the dated one (AC1j (g))
      const added = recordScreeningTest(book(tested(), 2, month), { screening: id, method, date: '2026-12', result: bad }, at(5));
      asks(added);
      counts(retractScreeningTest(added, id, screeningHistory(added, id)[0].id, at(6)), month, '2026-04-01');
    }
  });
  it('a later test moved to an earlier month by Edit asks, and its own booking counts', () => {
    for (const way of ['the web form', 'the phone\'s add-a-test sheet']) for (const month of ['2026-10', '2026-11']) {
      const f = WAYS[way](book(tested(), 2), 5), edited = correctScreeningTest(f, screeningHistory(f, id).find((e) => e.current)!.id, { screening: id, method, date: month, result: bad }, at(6));
      asks(edited, month);
      counts(book(edited, 7), '', month === '2026-10' ? '2027-01-01' : '2027-02-01');
    }
  });
  // AC1j (viii) reads "Completed" for these three. Bowel and bone density read it as stored.
  if (!['colorectal', 'dexa'].includes(id)) it('a later test moved to an earlier month by Edit asks after a "Completed" with no month given before it, and its own "Completed" counts', () => {
    for (const way of ['the web form', 'the phone\'s add-a-test sheet']) for (const month of ['2026-10', '2026-11']) {
      const f = WAYS[way](say(tested(), 2, ['followup_status', 'completed']), 5), edited = correctScreeningTest(f, screeningHistory(f, id).find((e) => e.current)!.id, { screening: id, method, date: month, result: bad }, at(6));
      asks(edited, month);
      const own = say(edited, 7, ['followup_status', 'completed']);
      expect([asked(own), read(own)]).toEqual([[['result', bad], ['followup_status', 'completed'], ['followup_date', '']], 'completed']);
      expect(card(own)).not.toContain(organize);
    }
  });
  it('a new test that is normal ends the booking', () => {
    for (const month of ['', '2026-03', '2027-02']) {
      const f = recordScreeningTest(book(tested(), 2, month), { screening: id, method, date: '2026-12', result: 'normal' }, at(5));
      expect([f.screenings[screeningFieldName(k('followup_status'))] || null, f.screenings[screeningFieldName(k('followup_date'))] || null]).toEqual([null, null]);
      expect(card(f)).toEqual([expect.stringMatching(/up to date$/)]);
    }
  });
  // Each way the screening's test is taken back. The page's rows go through its own writes, the phone's through its edit door.
  const none = 'not_yet_started';
  const CLEARS: Record<string, (g: RoadmapFile, n: number) => RoadmapFile> = {
    'the page: "Not yet started"': (g, n) => page(g, key, none, n),
    'the page: the method blanked': (g, n) => page(g, key, '', n),
    'the phone form: "Not yet started"': (g, n) => phone(g, n, [{ kind: 'screening', key, value: none }]),
    'the phone: the only test removed': (g, n) => {
      const alone = { ...g, screeningHistory: [] };
      return phone(alone, n, [{ kind: 'screeningTestRetract', screening: id, id: screeningHistory(alone, id)[0].id }]);
    },
    'the date blanked, then the result': (g, n) => say(say(g, n, ['last_date', '']), n + 1, ['result', '']),
    'the result blanked, then the date': (g, n) => say(say(g, n, ['result', '']), n + 1, ['last_date', '']),
    'the date blanked, then a normal result': (g, n) => say(say(g, n, ['last_date', '']), n + 1, ['result', 'normal']),
  };
  describe.each(Object.keys(CLEARS))('the test taken back, %s', (how) => {
    it('a booking is cleared, whatever its month, and the next abnormal test asks', () => {
      for (const month of ['2026-03', '2026-12', '2027-02', '']) {
        const cleared = CLEARS[how](WAYS['the web form'](book(tested(), 2, month), 5), 6);
        expect([field(cleared, 'followup_status'), field(cleared, 'followup_date')], month).toEqual([null, null]);
        const again = say(cleared, 10, ['last_date', ''], ['result', '']);
        asks(([[key, method], [k('last_date'), '2026-02'], [k('result'), bad]] as Pairs).reduce((g, [q, v], i) => page(g, q, v, 11 + i), again), '2026-02');
        for (const g of join(cleared, book(tested(), 2, month))) expect([field(g, 'followup_status'), field(g, 'followup_date')], month).toEqual([null, null]);
      }
    });
    it('a "Completed" is cleared too', () => {
      for (const month of ['2026-03', '']) {
        const before = say(tested(), 2, ['followup_status', 'completed'], ...(month ? [['followup_date', month] as const] : []));
        const cleared = CLEARS[how](before, 6);
        expect([field(cleared, 'followup_status'), field(cleared, 'followup_date')], month).toEqual([null, null]);
      }
    });
  });
  it('a letter: it moves no test beside a booking, and a test it dates follows the same rule', () => {
    const scan = { colorectal: method === 'fit_annual' ? 'other' : 'colonoscopy', breast: 'mammogram', cervical: 'other', lung: 'ct', dexa: 'dexa' }[id];
    const letter = (f: RoadmapFile) => writeScreeningDates(f, [{ key: k('last_date'), date: '2026-12-10', ticked: true, scan, result: bad }], at(5));
    const held = book(tested(), 2, '2026-03');
    expect(letter(held)).toMatchObject({ written: 0, file: held });
    const undated = (month: string) => letter(book(say(person(), 1, ['result', bad]), 2, month));
    expect(undated('2026-03').written).toBe(1);
    asks(undated('2026-03').file);
    counts(undated('2027-02').file, '2027-02');
  });

  it('devices that have not synced: a booking with no month counts only for the test it was given for, whichever was saved last', () => {
    for (const [test, answer] of [[20, 30], [30, 20]]) for (const busy of [0, 3]) {
      const a = book(Array.from({ length: busy }).reduce<RoadmapFile>((f, _, i) => other(f, 5 + i), tested()), answer), b = WAYS['the web form'](tested(), test), c = other(tested(), 25);
      for (const f of join(a, b)) {
        asks(f);
        for (const g of join(f, c)) asks(g);
        counts(book(f, 40));
        for (const g of join(book(f, 40), b)) counts(g);
      }
    }
    // The other device had read the booking, or the booking its test.
    const f = book(tested(), 10);
    for (const g of join(WAYS['the web form'](f, 20), f)) asks(g);
    const t = WAYS['the web form'](other(tested(), 5), 20);
    for (const g of join(book(t, 30), t)) counts(g);
  });
  // The new rule only reads: a save decides on the stored answers. Bone density reads "Completed" as stored.
  if (id !== 'dexa') it('devices that have not synced: a new abnormal test asks, also beside a "Completed" another device gave to the booking', () => {
    const both = book(tested(), 2, '2026-03'), done = say(both, 5, ['followup_status', 'completed'], ['followup_date', '2026-03']);
    for (const way of ['the web form', 'the phone form', 'the phone\'s add-a-test sheet']) for (const f of join(WAYS[way](both, 20), done)) {
      // The sheet proves a separate cervical test after a completed follow-up: AC1o's own card.
      if (id === 'cervical' && way.includes('sheet')) expect(card(f)).toEqual(['[attention] Discuss your new cervical result']); else asks(f);
    }
  });
  if (id === 'colorectal') it('a booking that is not shown is ended by the next save of the abnormal result, by every door', () => {
    const hidden = WAYS['the date alone'](book(tested(), 2, '2026-03'), 5), same = { screening: id, method, date: '2026-12', result: bad };
    asks(hidden);
    const doors: Record<string, RoadmapFile> = {
      page: page(hidden, k('result'), bad, 6), phone: phone(hidden, 6, [{ kind: 'screening', key: k('result'), value: bad }]), sheet: recordScreeningTest(hidden, same, at(6)),
      'the same test edited': correctScreeningTest(hidden, null, same, at(6)), 'moved by Edit': correctScreeningTest(hidden, null, { ...same, date: '2026-11' }, at(6)),
    };
    for (const [door, f] of Object.entries(doors)) expect([field(f, 'followup_status'), field(f, 'followup_date'), field(f, 'result')], door).toEqual([null, null, bad]);
  });
  it('on a clock that is behind, a booking stands over the answer it replaces', () => {
    const cloud = say(other(tested(), 5), 30, ['followup_status', 'not_organized']);
    for (const f of join(book(cloud, 10), cloud)) counts(f, '', '2026-04-01');
  });
  it('rows with no counter, or no times at all: the booking counts', () => {
    const f = book(tested(), 5), bare = JSON.parse(JSON.stringify(f.screenings, (q, v) => (q === 'lamport' ? undefined : v))), { fieldStamps: _, ...plain } = bare;
    for (const screenings of [bare, plain]) counts({ ...f, screenings }, '', '2026-04-01');
  });
});

describe('US-07 AC1j (xi): "Completed" is not a booking', () => {
  it.each([['colorectal', 'colorectal_method', 'fit_annual', 'abnormal'], ['dexa', 'dexa_screening', 'dexa_scan', 'osteoporosis']])('%s: a completed follow-up is read as stored after a later test', (id, key, method, bad) => {
    const f = ([[key, method], [`${id}_last_date`, '2026-01'], [`${id}_result`, bad], [`${id}_followup_status`, 'completed'], [`${id}_followup_date`, '2026-03'], [`${id}_last_date`, '2026-12']] as Pairs)
      .reduce((g, [q, v], i) => saveRecordScreening(g, q, v, at(i)), createEmptyFile({ deviceId: 'd', now: at(0) }));
    expect(fileScreeningRows(f.screenings).filter((r) => r.screeningKey.includes('followup')).map((r) => r.value)).toEqual(['completed', '2026-03']);
  });
});
