// US-07 AC1l: "Not having it (agreed with my doctor)". The answer counts only while it was written strictly after the
// same screening's result, last date and method. Settled with Dr Brad's agent, 2026-12-23.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { buildErasedFile } from './erase';
import { agreedAnswerCounts, fileScreeningRows, screeningFieldName } from './file-inputs';
import { SCREENING_OPTIONS } from './input-form';
import { LUNG_PAGE } from './library/screening-more';
import { rawDose } from './mappings';
import { getPlan, readRecord } from './mcp-read-tools';
import type { ToolOutcome } from './mcp-tool-contract';
import { mergeFiles } from './merge';
import { migrateFile } from './migrate';
import { computePlan, derivePlanInputs } from './plan';
import { computeRecordPlan } from './record-plan';
import { recordReminderSchedule } from './record-reminders';
import { recordScreeningForms } from './record-screening-form';
import { buildRecordScreen } from './record-screen';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule, followupKinds } from './reminder-schedule';
import { createEmptyFile, type FileScreenings, type RoadmapFile } from './roadmap-file';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest } from './screening-history';
import { asksEachResult, ruleOf } from './screening-rules';
import { stampFields } from './merge-fields';
import { setScreening } from './state-edits';
import { screeningSchema } from './upsert-schemas';
import { buildVisitReport, visitExtras } from './visit-report';
import { cmpClock } from './record-time';

const AGREED = 'agreed_not_having';
const NOW = new Date('2026-12-23T12:00:00Z');
const IDS = ['colorectal', 'breast', 'cervical', 'lung', 'dexa'] as const;
type Id = (typeof IDS)[number];
const METHOD: Record<Id, [key: string, value: string, other?: string]> = {
  colorectal: ['colorectal_method', 'fit_annual', 'colonoscopy_10yr'], breast: ['breast_frequency', 'annual', 'biennial'],
  cervical: ['cervical_method', 'hpv_every_5yr', 'pap_every_3yr'], lung: ['lung_screening', 'annual_ldct'], dexa: ['dexa_screening', 'dexa_scan'],
};
const abnormal = (id: Id) => (id === 'dexa' ? 'osteoporosis' : 'abnormal');
const at = (second: number) => new Date(Date.UTC(2026, 11, 10, 0, 0, second)).toISOString();
const OPTS = { deviceId: 'b', now: NOW.toISOString() };

/** A woman with one abnormal result per screening, each answer saved a second apart. */
function tested(birthYear = 1964, last = '2026-10'): RoadmapFile {
  let file = createEmptyFile({ deviceId: 'a', now: at(0) });
  file.profile = { ...file.profile, sex: 'female', birthYear, birthMonth: 1, heightCm: 165, unitSystem: 'si' };
  let n = 0;
  const set = (key: string, value: string) => { file = setScreening(file, key, value, at(n++)); };
  set('lung_smoking_history', 'former_smoker');
  set('lung_pack_years', '30');
  for (const id of IDS) { set(METHOD[id][0], METHOD[id][1]); set(`${id}_last_date`, last); set(`${id}_result`, abnormal(id)); }
  return file;
}
const agree = (file: RoadmapFile, when = 100, ids: readonly Id[] = IDS) =>
  ids.reduce((f, id, i) => saveRecordScreening(f, `${id}_followup_status`, AGREED, at(when + i)), file);
const status = (file: RoadmapFile, id: Id) => fileScreeningRows(file.screenings).find((r) => r.screeningKey === `${id}_followup_status`)?.value;
const raw = (file: RoadmapFile, id: Id) => file.screenings[screeningFieldName(`${id}_followup_status`)];
const mine = (id: Id) => (c: { id: string }) => c.id === `screening-${id}` || c.id.startsWith(`screening-${id}-`);

const dataOf = (out: ToolOutcome) => (out.status === 'ok' ? out.data : null);
/** What every reader says of one screening. */
function read(file: RoadmapFile, id: Id, now = NOW) {
  const plan = computePlan(file, now);
  const cards = plan.results.suggestions.filter(mine(id));
  const connector = dataOf(getPlan(file, now.toISOString())) as { suggestions: typeof cards; screenings: Record<string, unknown> };
  const record = dataOf(readRecord(file, {})) as { screenings: Record<string, unknown> };
  const { inputs, unitSystem } = derivePlanInputs(file, rawDose);
  const chat = JSON.parse(buildChatContextJson(chatContextOf(inputs, unitSystem, [], fileScreeningRows(file.screenings), []), undefined, { now })!);
  const field = screeningFieldName(`${id}_followup_status`);
  const asked = recordScreeningForms(file, now).screenings.flatMap((s) => s.groups).flatMap((g) => g.fields)
    .find((f) => 'key' in f && f.key === `${id}_followup_status`);
  const report = buildVisitReport(buildRecordScreen(file, now.toISOString(), {}, { documentShelf: () => [], idOf: () => '' }), visitExtras(file, now));
  expect(connector.suggestions.filter(mine(id)).map((c) => c.title)).toEqual(cards.map((c) => c.title));
  expect(chat.currentSuggestions.filter(mine(id)).map((c: { title: string }) => c.title)).toEqual(cards.map((c) => c.title));
  const due = (items: Array<{ category: string; dueAt: string }>) => items.filter((i) => i.category === `screening_${id}`).map((i) => i.dueAt);
  return {
    cards: cards.map((c) => `[${c.priority}] ${c.title} :: ${c.description}`),
    words: [record.screenings[field], chat.screenings[field], connector.screenings[field], asked && 'value' in asked ? asked.value : undefined],
    printed: JSON.stringify(report).includes('Not having it (agreed with my doctor)'),
    web: due(computeReminderSchedule(file, now)), phone: due(recordReminderSchedule(file, now)), kind: followupKinds(file, now)[`screening_${id}`],
    myHealth: (computeRecordPlan(file, now)?.suggestions ?? []).filter(mine(id)).map((c) => c.title),
  };
}

// Brad approved the words for colonoscopy, mammogram, HPV and low-dose CT on 2026-12-25. The rest use the shared names.
const CARDS: Record<string, [title: string, declined: string]> = {
  fit_annual: ['Colonoscopy', 'a colonoscopy after your positive FIT test'],
  colonoscopy_10yr: ['Repeat colonoscopy', 'a repeat colonoscopy after polyps were found on your colonoscopy'],
  'colorectal other': ['Follow-up investigation', 'a follow-up investigation after your abnormal result'],
  annual: ['Diagnostic imaging or biopsy', 'diagnostic imaging or a biopsy after your abnormal mammogram'],
  biennial: ['Diagnostic imaging or biopsy', 'diagnostic imaging or a biopsy after your abnormal mammogram'],
  hpv_every_5yr: ['Colposcopy', 'a colposcopy after your positive HPV result'], pap_every_3yr: ['Colposcopy', 'a colposcopy after your abnormal Pap test'],
  hpv_self_every_3yr: ['Follow-up cervical test', 'a follow-up cervical test after your positive self-collected HPV test'],
  cotest_every_5yr: ['Colposcopy', 'a colposcopy after your abnormal co-test result'],
  'cervical other': ['Colposcopy', 'a colposcopy after your abnormal result'],
  annual_ldct: ['Follow-up imaging', 'follow-up imaging after your abnormal LDCT result'],
  dexa_scan: ['Treatment review', 'a treatment review after your recorded result of osteoporosis'],
};
const card = (method: string) => {
  const [title, declined] = CARDS[method];
  return `[info] ${title}: decided with your doctor :: You recorded that you and your doctor decided not to go ahead with ${declined}. If your health or your wishes change, talk to your doctor again.`;
};

describe('US-07 AC1l: the card, the same at any age, and no follow-up reminder', () => {
  it.each(Object.keys(CARDS))('%s names its own test', (name) => {
    const id = IDS.find((i) => ruleOf(i).choice.options.some((o) => o.value === name) || name.startsWith(i))!;
    const file = agree(setScreening(tested(), METHOD[id][0], name.split(' ').at(-1)!, at(50)));
    expect(read(file, id).cards).toEqual([card(name)]);
  });

  it('the lung library page says the follow-up also ends with this answer, in Dr Brad\'s words', () => {
    expect(JSON.stringify(LUNG_PAGE)).toContain('because it does not ask when someone quit. If a scan finds something that needs follow-up, the plan keeps that follow-up, even past 80, until it is done or you record that you and your doctor decided against it. Follow-up is part of diagnosis, not routine screening."');
  });

  // Dates: the routine interval from October 2026. Past the routine ages nothing is left to remind of.
  // The iPhone keeps to the named authority's ages, so no bone density before 65.
  it.each([
    ['colorectal', 1964, ['2027-10-01'], true], ['breast', 1964, ['2027-10-01'], true], ['cervical', 1964, ['2031-10-01'], true],
    ['lung', 1964, ['2027-10-01'], true], ['dexa', 1964, ['2028-10-01'], false],
    ['colorectal', 1938, [], true], ['breast', 1938, ['2027-10-01'], true], ['cervical', 1938, [], true], ['lung', 1938, [], true], ['dexa', 1938, ['2028-10-01'], true],
  ] as Array<[Id, number, string[], boolean]>)('%s, born %i: every reader takes the answer, and only a routine reminder is left', (id, born, web, phoneToo) => {
    const out = read(agree(tested(born)), id);
    expect(out.phone).toEqual(phoneToo ? web : []);
    expect(out).toMatchObject({ cards: [card(METHOD[id][1])], words: Array(4).fill(AGREED), printed: true, web, kind: undefined, myHealth: [] });
  });

  // Brad 2026-12-24, passed on by his agent: "routine reminders continue, such as a yearly FIT."
  it.each([
    ['fit_annual', '2027-10-01'], ['colonoscopy_10yr', '2036-10-01'], ['colorectal other', '2027-10-01'], ['annual', '2027-10-01'], ['biennial', '2028-10-01'],
    ['hpv_every_5yr', '2031-10-01'], ['hpv_self_every_3yr', '2029-10-01'], ['cotest_every_5yr', '2031-10-01'], ['pap_every_3yr', '2029-10-01'], ['cervical other', '2027-10-01'], ['annual_ldct', '2027-10-01'], ['dexa_scan', '2028-10-01'],
  ])('%s: the routine reminder continues within the routine ages, on the web and the iPhone', (name, due) => {
    const id = IDS.find((i) => ruleOf(i).choice.options.some((o) => o.value === name) || name.startsWith(i))!;
    // 62, or 66 for bone density: inside Dr Brad's ages and the named authority's.
    const file = agree(setScreening(tested(id === 'dexa' ? 1960 : 1964), METHOD[id][0], name.split(' ').at(-1)!, at(50)));
    expect(read(file, id)).toMatchObject({ web: [due], phone: [due], kind: undefined });
  });

  // Brad 2026-12-24, passed on by his agent: "My health shows the filled-in answer only, no new card there; the card is in the full plan."
  it('My health on the web and the iPhone shows the filled-in answer and no card; the full plan has the card', () => {
    for (const born of [1964, 1960, 1938]) {
      const file = agree(tested(born));
      const screen = buildRecordScreen(file, NOW.toISOString(), {}, { documentShelf: () => [], idOf: () => '' });
      expect(JSON.stringify(screen.plan)).not.toMatch(/decided with your doctor|-followup"/);
      const answers = screen.myData.screenings.flatMap((s) => s.groups).flatMap((g) => g.fields)
        .flatMap((f) => ('key' in f && f.key.endsWith('_followup_status') && 'value' in f ? [[f.key, f.value]] : []));
      expect(answers).toEqual(IDS.map((id) => [`${id}_followup_status`, AGREED]));
      for (const id of IDS) expect(read(file, id), `${id} ${born}`).toMatchObject({ myHealth: [], cards: [card(METHOD[id][1])] });
    }
  });

  it.each([[15], [undefined]])('lung below the routine pack-years (%s) keeps the card and gets no reminder', (packs) => {
    const file = agree(setScreening(tested(), 'lung_pack_years', packs === undefined ? '' : String(packs), at(50)));
    expect(read(file, 'lung')).toMatchObject({ cards: [card('annual_ldct')], web: [], phone: [] });
  });

  it('years later, with the routine date long past, nothing says up to date', () => {
    for (const born of [1964, 1938]) for (const id of IDS) {
      const later = read(agree(tested(born)), id, new Date('2034-06-01T12:00:00Z'));
      expect(later.cards, `${id} ${born}`).toEqual([card(METHOD[id][1])]);
      expect(JSON.stringify(later)).not.toMatch(/up to date/i);
    }
  });

  it('picking it clears the follow-up date and the time the report gave', () => {
    let file = tested();
    for (const [key, value] of [['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2026-11'], ['colorectal_followup_interval_years', '5']]) file = setScreening(file, key, value, at(60));
    const out = agree(file).screenings;
    expect([out.colorectalFollowupDate, out.colorectalFollowupIntervalYears]).toEqual(['', null]);
  });
});

/** Every writer that can change a result, last date or method. Each makes the answer blank, by moving that field's stamp. */
const WRITERS: Array<[string, (file: RoadmapFile, id: Id, when: string) => RoadmapFile, fields: string[]]> = [
  ['a later month', (f, id, t) => setScreening(f, `${id}_last_date`, '2026-12', t), ['last_date']],
  ['an earlier month', (f, id, t) => setScreening(f, `${id}_last_date`, '2026-08', t), ['last_date']],
  ['the date cleared', (f, id, t) => setScreening(f, `${id}_last_date`, '', t), ['last_date']],
  ['the same abnormal result written again', (f, id, t) => setScreening(f, `${id}_result`, abnormal(id), t), ['result']],
  ['another method', (f, id, t) => setScreening(f, METHOD[id][0], METHOD[id][2] ?? METHOD[id][1], t), ['method']],
  ['a day in a later month', (f, id, t) => setScreening(f, `${id}_last_date`, '2026-11-14', t), ['last_date']],
  ['a later day in the same month', (f, id, t) => setScreening(f, `${id}_last_date`, '2026-10-14', t), ['last_date']],
  ['a newer test added', (f, id, t) => recordScreeningTest(f, { screening: id, method: METHOD[id][1], date: '2026-12', result: abnormal(id) }, t), ['last_date', 'result']],
  ['the current test corrected to another month', (f, id, t) => correctScreeningTest(f, null, { screening: id, method: METHOD[id][1], date: '2026-09', result: abnormal(id) }, t), ['last_date']],
  ['the current test corrected to another result', (f, id, t) => correctScreeningTest(f, null, { screening: id, method: METHOD[id][1], date: '2026-10', result: 'awaiting' }, t), ['result']],
  ['a newer test added, then removed', (f, id, t) => {
    const added = recordScreeningTest(f, { screening: id, method: METHOD[id][1], date: '2026-12', result: abnormal(id) }, t);
    return retractScreeningTest(added, id, added.screeningHistory.at(-1)!.id, t);
  }, ['last_date', 'result']],
  ['the current test removed', (f, id, t) => retractScreeningTest(f, id, null, t), ['method', 'last_date', 'result']],
];

describe('US-07 AC1l: any write to the result, last date or method asks again', () => {
  it.each(WRITERS)('%s', (_what, write, fields) => {
    for (const id of IDS) {
      const before = agree(tested());
      const after = write(before, id, at(200));
      for (const f of fields) {
        const key = screeningFieldName(f === 'method' ? METHOD[id][0] : `${id}_${f}`);
        expect(after.screenings.fieldStamps![key], `${id} ${f}`).not.toEqual(before.screenings.fieldStamps![key]);
      }
      expect(status(after, id), id).not.toBe(AGREED);
      for (const other of IDS) if (other !== id) expect(status(after, other), `${id} leaves ${other}`).toBe(AGREED);
      // Given again it counts, while the test has a last date.
      const dated = !!after.screenings[screeningFieldName(`${id}_last_date`)];
      expect(status(agree(after, 300, [id]), id), `${id} answered again`).toBe(dated ? AGREED : undefined);
    }
  });

  it('a date moved away and back asks again', () => {
    for (const id of IDS) {
      const away = setScreening(agree(tested()), `${id}_last_date`, '2026-12', at(200));
      expect(status(setScreening(away, `${id}_last_date`, '2026-10', at(201)), id), id).toBeUndefined();
    }
  });

  it('normal, then abnormal in the same month, asks again: urgent card, follow-up reminder, no reader sees the word', () => {
    for (const id of IDS) {
      const before = agree(tested(), 100, [id]), older = (f: RoadmapFile, value: string, n: number) => ({ ...f, screenings: stampFields(f.screenings, { [`${id}Result`]: value }, at(n)) });
      const file = older(older(before, 'normal', 200), abnormal(id), 201);
      expect(raw(file, id)).toBe(AGREED); // an older app leaves the word in the file
      const out = read(file, id);
      expect(out.cards[0], id).toMatch(/^\[urgent\] Organize /);
      expect(out.words[0]).toBeNull();
      expect(JSON.stringify([out.words, readRecord(file, {}).text.split('"screeningHistory"')[0].match(new RegExp(`"${id}FollowupStatus":"[^"]*"`))])).not.toContain(AGREED);
      expect(out).toMatchObject({ web: ['2026-10-01'], phone: [], printed: false, kind: { kind: 'organize' } });
    }
  });

  it('other writes leave it: another answer, an older test, and loading the file three times', () => {
    let file = setScreening(agree(tested()), 'endometrial_discussion', 'discussed', at(200));
    file = recordScreeningTest(file, { screening: 'colorectal', method: 'fit_annual', date: '2024-01', result: 'abnormal' }, at(201));
    for (let i = 0; i < 3; i++) file = migrateFile(JSON.parse(JSON.stringify(file)), OPTS);
    for (const id of IDS) expect(status(file, id), id).toBe(AGREED);
  });

  // Stated limit: a last date saved before its result blanks the answer, and the plan says Organize until the result is entered.
  it('a later last date with no result yet asks again and says Organize', () => {
    const file = saveRecordScreening(agree(tested()), 'colorectal_last_date', '2026-12', at(200));
    expect(read(file, 'colorectal')).toMatchObject({ cards: [expect.stringContaining('[urgent] Organize colonoscopy')], web: ['2026-12-01'] });
  });
});

describe('US-07 AC1l: the full write stamp decides, and a tie or a missing stamp is blank', () => {
  const stamp = ([lamport, updatedAt]: [number, string]) => ({ lamport, updatedAt });
  // The object's own stamp is its newest write, as every writer leaves it.
  const newest = (all: Array<[number, string] | null>) => all.reduce<[number, string]>((best, x) => (x && cmpClock(stamp(x), stamp(best)) > 0 ? x : best), [0, at(0)]);
  const s = (answer: [number, string] | null, about: Array<[number, string] | null>, own = newest([answer, ...about])): FileScreenings => {
    const named = [['colorectalFollowupStatus', answer], ['colorectalResult', about[0]], ['colorectalLastDate', about[1]], ['colorectalMethod', about[2]]] as const;
    return { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-10', colorectalResult: 'abnormal', colorectalFollowupStatus: AGREED, ...stamp(own),
      fieldStamps: Object.fromEntries(named.flatMap(([k, v]) => (v ? [[k, stamp(v)]] : []))) };
  };
  const OLD: [number, string] = [1, at(1)];
  const NONE = undefined as unknown as number;
  it.each([
    ['later in time', [2, at(9)], [OLD, OLD, OLD], true],
    ['later in time, lower counter', [0, at(9)], [OLD, OLD, OLD], false],
    ['later in time, counter equal to the result', [2, at(9)], [[2, at(1)], OLD, OLD], false],
    ['later in time, counter equal to the last date', [2, at(9)], [OLD, [2, at(1)], OLD], false],
    ['later in time, counter equal to the method', [2, at(9)], [OLD, OLD, [2, at(1)]], false],
    ['the test has no counter', [1, at(9)], [[NONE, at(1)], [NONE, at(1)], [NONE, at(1)]], true],
    ['the answer has no counter', [NONE, at(9)], [[0, at(1)], [NONE, at(1)], [NONE, at(1)]], false],
    ['higher counter, earlier in time', [9, at(5)], [[1, at(9)], OLD, OLD], false],
    ['same time, higher counter', [2, at(9)], [[1, at(9)], OLD, OLD], true],
    ['the same instant in another spelling, higher counter', [2, at(9)], [[1, '2026-12-10T01:00:09+01:00'], OLD, OLD], true],
    ['tied with the result', [9, at(9)], [[9, at(9)], OLD, OLD], false],
    ['tied with the last date', [9, at(9)], [OLD, [9, at(9)], OLD], false],
    ['tied with the method', [9, at(9)], [OLD, OLD, [9, at(9)]], false],
    ['the result is newer', [1, at(5)], [[2, at(9)], OLD, OLD], false],
    ['the last date is newer', [1, at(5)], [OLD, [2, at(9)], OLD], false],
    ['the method is newer', [1, at(5)], [OLD, OLD, [2, at(9)]], false],
    ['the result time cannot be read', [9, at(9)], [[1, 'soon'], OLD, OLD], false],
    ['the answer time cannot be read', [9, ''], [[1, ''], OLD, OLD], false],
  ] as Array<[string, [number, string], Array<[number, string]>, boolean]>)('%s', (_what, answer, about, counts) => {
    expect(agreedAnswerCounts(s(answer, about), ruleOf('colorectal'))).toBe(counts);
  });

  it('no stamps, one stamp missing, or a whole-object edit: blank', () => {
    const { fieldStamps: _none, ...bare } = s(OLD, [OLD, OLD, OLD]);
    expect(agreedAnswerCounts(bare, ruleOf('colorectal'))).toBe(false);
    for (const gap of [0, 1, 2]) expect(agreedAnswerCounts(s([9, at(9)], [0, 1, 2].map((i) => (i === gap ? null : OLD))), ruleOf('colorectal'))).toBe(false);
    expect(agreedAnswerCounts(s([9, at(9)], [OLD, OLD, OLD], [10, at(10)]), ruleOf('colorectal'))).toBe(false);
    // A hand-made object whose own stamp runs behind: the unstamped method may not borrow it.
    expect(agreedAnswerCounts(s([9, at(9)], [OLD, OLD, null], OLD), ruleOf('colorectal'))).toBe(false);
    const undated = { ...s([9, at(9)], [OLD, null, OLD]) } as Partial<FileScreenings>;
    delete undated.colorectalLastDate;
    expect(agreedAnswerCounts(undated as FileScreenings, ruleOf('colorectal'))).toBe(false);
  });

  it.each(IDS)('%s: a last date cleared on another device before the answer: blank, and no card says "decided"', (id) => {
    // The answering device made more changes, so its answer has the later time and the higher counter.
    const busy = ['31', '30', '31'].reduce((f, years, i) => setScreening(f, 'lung_pack_years', years, at(60 + i)), tested());
    const answered = agree(busy, 100, [id]);
    const cleared = setScreening(tested(), `${id}_last_date`, '', at(50));
    for (const file of [mergeFiles(answered, cleared, OPTS), mergeFiles(cleared, answered, OPTS)]) {
      expect(raw(file, id)).toBe(AGREED);
      expect(status(file, id)).toBeUndefined();
      expect(computePlan(file, NOW).results.suggestions.filter(mine(id)).map((c) => c.title).join()).not.toMatch(/decided with your doctor/);
    }
  });

  // A missing counter reads as 0, as it does in a merge. A new answer is always at 1 or more, so it counts; an answer
  // with no counter never does.
  it('a record whose older rows have no counter takes a new answer, and an answer with no counter is blank', () => {
    const bare = (file: RoadmapFile): RoadmapFile => JSON.parse(JSON.stringify(file, (key, value) => (key === 'lamport' ? undefined : value)));
    const load = (file: RoadmapFile) => migrateFile(JSON.parse(JSON.stringify(file)), OPTS);
    for (const old of [bare(tested()), load(bare(tested()))]) {
      for (const id of IDS) {
        const file = agree(old, 100, [id]);
        const merged = [mergeFiles(file, old, OPTS), mergeFiles(old, file, OPTS)];
        expect([file, load(file), ...merged].map((f) => status(f, id)), id).toEqual(Array(4).fill(AGREED));
        expect(status(setScreening(file, `${id}_result`, abnormal(id), at(200)), id), `${id} new result`).toBeUndefined();
        expect([bare(file), load(bare(file))].map((f) => status(f, id)), `${id} no counter`).toEqual([undefined, undefined]);
      }
    }
  });

  it('another word is never touched', () => {
    const file = setScreening(tested(), 'colorectal_followup_status', 'scheduled', at(60));
    expect(status(setScreening(file, 'colorectal_result', 'abnormal', at(70)), 'colorectal')).toBe('scheduled');
    expect(agreedAnswerCounts(file.screenings, ruleOf('colorectal'))).toBe(false);
  });
});

describe('US-07 AC1l: two devices, both merge orders', () => {
  const both = (a: RoadmapFile, b: RoadmapFile, id: Id) => [mergeFiles(a, b, OPTS), mergeFiles(b, a, OPTS)].map((f) => status(migrateFile(JSON.parse(JSON.stringify(f)), OPTS), id));
  /** The other device's edit, on a copy that never saw the answer, at exactly `stamp`. */
  const other = (id: Id, field: string, value: string, stamp: { lamport: number; updatedAt: string }) => {
    const file = tested();
    const key = screeningFieldName(field === 'method' ? METHOD[id][0] : `${id}_${field}`);
    return { ...file, screenings: { ...file.screenings, [key]: value, ...stamp, fieldStamps: { ...file.screenings.fieldStamps, [key]: stamp } } } as RoadmapFile;
  };

  it('an older copy keeps the answer; a newer abnormal result, date or method from the other device clears it; a tie clears it', () => {
    for (const id of IDS) {
      const answered = agree(tested(), 100, [id]);
      const mark = answered.screenings.fieldStamps![screeningFieldName(`${id}_followup_status`)] as { lamport: number; updatedAt: string };
      expect(both(answered, tested(), id), `${id} older copy`).toEqual([AGREED, AGREED]);
      for (const [field, value] of [['result', abnormal(id)], ['last_date', '2026-12'], ['method', METHOD[id][2] ?? METHOD[id][1]]]) {
        expect(both(answered, other(id, field, value, { lamport: mark.lamport + 1, updatedAt: at(101) }), id), `${id} ${field} newer`).toEqual([undefined, undefined]);
        expect(both(answered, other(id, field, value, mark), id), `${id} ${field} tied`).toEqual([undefined, undefined]);
        expect(both(answered, other(id, field, value, { lamport: mark.lamport - 1, updatedAt: mark.updatedAt }), id), `${id} ${field} just before`).toEqual([AGREED, AGREED]);
      }
    }
  });

  it('an answer given before the other device\'s test arrived is blank when its counter is equal or lower, and counts once given again', () => {
    for (const id of IDS) {
      const answered = agree(tested(), 100, [id]);
      for (const [key, value] of [[`${id}_result`, abnormal(id)], [`${id}_last_date`, '2026-12'], [METHOD[id][0], METHOD[id][2] ?? METHOD[id][1]]]) {
        const equal = setScreening(tested(), key, value, at(90));
        const higher = setScreening(setScreening(tested(), 'endometrial_discussion', 'discussed', at(80)), key, value, at(90));
        const [answer, one, two] = [answered, equal, higher].map((f, i) => f.screenings.fieldStamps![screeningFieldName(i ? key : `${id}_followup_status`)]!.lamport!);
        expect([one >= answer, two - one]).toEqual([true, 1]);
        for (const crossed of [equal, higher]) {
          expect(both(answered, crossed, id), `${id} ${key}`).toEqual([undefined, undefined]);
          // Given after the sync, on a phone whose clock runs a minute behind the test it has just received.
          for (const f of [mergeFiles(answered, crossed, OPTS), mergeFiles(crossed, answered, OPTS)]) expect(status(agree(f, 30, [id]), id), `${id} ${key} given again`).toBe(AGREED);
        }
      }
      // The answer's counter is one above its own test's.
      const ahead = agree(setScreening(tested(), 'endometrial_discussion', 'discussed', at(95)), 100, [id]);
      expect(both(ahead, setScreening(tested(), `${id}_result`, abnormal(id), at(90)), id), `${id} counted from its own test`).toEqual([undefined, undefined]);
    }
  });

  it('the follow-up is completed on the other device: the later of the two stands, and a month this device never held stays, but for breast, cervical and lung goes with the answer (AC1j)', () => {
    for (const id of IDS) for (const booked of [false, true]) {
      const set = (f: RoadmapFile, part: string, value: string, when: number) => saveRecordScreening(f, `${id}_followup_${part}`, value, at(when));
      const base = booked ? set(set(tested(), 'status', 'scheduled', 60), 'date', '2027-03', 61) : tested();
      const ends = (answered: number, done: number) => {
        const [a, b] = [set(base, 'status', AGREED, answered), set(set(base, 'status', 'completed', done), 'date', '2026-11', done + 1)];
        return [mergeFiles(a, b, OPTS), mergeFiles(b, a, OPTS)].map((f) => [status(f, id), f.screenings[screeningFieldName(`${id}_followup_date`)] ?? '', read(f, id).cards.some((c) => c.includes('decided with your doctor'))]);
      };
      expect(ends(100, 200), `${id} answered first`).toEqual(Array(2).fill(['completed', '2026-11', false]));
      expect(ends(200, 100), `${id} completed first, not seen`).toEqual(Array(2).fill([AGREED, booked || asksEachResult(ruleOf(id)!) ? '' : '2026-11', true]));
    }
  });

  it('an answer given right after a result, date or method on one device counts, also when the clock steps back', () => {
    for (const id of IDS) for (const [key, value] of [[`${id}_result`, abnormal(id)], [`${id}_last_date`, '2026-12'], [METHOD[id][0], METHOD[id][2] ?? METHOD[id][1]]]) {
      const written = setScreening(tested(), key, value, at(90));
      for (const when of [90, 91, 10]) expect(status(agree(written, when, [id]), id), `${id} ${key} ${when}`).toBe(AGREED);
    }
  });

  it('an erase wins over a stale device that still holds the answer, also once the same test is entered again', () => {
    const stale = agree(tested());
    const erased = buildErasedFile({ stored: stale, own: stale, device: null, ctx: { deviceId: 'a', now: at(300) } });
    let again = erased;
    for (const [key, value] of [['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2026-10'], ['colorectal_result', 'abnormal']]) again = setScreening(again, key, value, at(301));
    expect([...both(erased, stale, 'colorectal'), ...both(again, stale, 'colorectal')]).toEqual(Array(4).fill(undefined));
  });
});

describe('US-07 AC1l: an answer that never saw the test', () => {
  it('chat takes the answer only from a sender that checked its stamps', () => {
    for (const id of IDS) {
      const file = agree(tested(), 100, [id]);
      const { inputs, unitSystem } = derivePlanInputs(file, rawDose);
      const titles = (payload: object) => (JSON.parse(buildChatContextJson(payload, undefined, { now: NOW })!).currentSuggestions as Array<{ id: string; title: string }>).filter(mine(id)).map((c) => c.title);
      const sent = chatContextOf(inputs, unitSystem, [], fileScreeningRows(file.screenings), []);
      expect(titles(sent)).toEqual([expect.stringMatching(/decided with your doctor$/)]);
      // An older app copies the stored word as it is, also beside a newer abnormal result.
      const older = { ...sent, screenings: sent.screenings.map((r) => (r.screeningKey === `${id}_followup_status` ? { ...r, value: AGREED } : r)) };
      expect(titles(older)).toEqual([expect.stringMatching(/^Organize /)]);
    }
  });
});

describe('US-07 AC1l: the word at each door', () => {
  const option = { value: AGREED, label: 'Not having it (agreed with my doctor)' };
  const schema = new Ajv2020({ strict: false }).compile(JSON.parse(readFileSync(join(__dirname, '../../../docs/health-roadmap-file.schema.json'), 'utf8')));

  it('is the fourth choice, passes the value check and the published schema, and the version stays', () => {
    expect(SCREENING_OPTIONS.followup_status.at(-1)).toEqual(option);
    const file = JSON.parse(JSON.stringify(agree(tested())));
    for (const id of IDS) expect(screeningSchema.safeParse({ screeningKey: `${id}_followup_status`, value: AGREED }).success).toBe(true);
    expect(schema(file), JSON.stringify(schema.errors)).toBe(true);
    expect(schema({ ...file, screenings: { ...file.screenings, breastFollowupStatus: 'agreed' } })).toBe(false);
    expect(file.schemaVersion).toBe(tested().schemaVersion);
  });

  // Bone density asks its follow-up without a scan date. The answer has no date to follow, so it would not count.
  it('is not offered for bone density until the scan has a date', () => {
    const offered = (file: RoadmapFile) => JSON.stringify(recordScreeningForms(file, NOW).screenings.find((s) => s.id === 'bone-density')).includes(option.label);
    let undated = createEmptyFile({ deviceId: 'a', now: at(0) });
    undated.profile = tested().profile;
    undated = setScreening(setScreening(undated, 'dexa_screening', 'dexa_scan', at(1)), 'dexa_result', 'osteoporosis', at(2));
    expect([offered(undated), offered(setScreening(undated, 'dexa_last_date', '2026-10', at(3)))]).toEqual([false, true]);
    expect(status(agree(undated, 100, ['dexa']), 'dexa')).toBeUndefined();
  });

  it.each(IDS)('is not offered for %s once the follow-up is completed, so its date stays', (id) => {
    const offered = (file: RoadmapFile) => {
      const status = recordScreeningForms(file, NOW).screenings.flatMap((s) => s.groups.flatMap((g) => g.fields)).find((q) => 'key' in q && q.key === `${id}_followup_status`)!;
      return 'options' in status && status.options.some((o) => o.value === AGREED);
    };
    const completed = setScreening(tested(), `${id}_followup_status`, 'completed', at(200));
    const scheduled = setScreening(tested(), `${id}_followup_status`, 'scheduled', at(200));
    expect([offered(tested()), offered(scheduled), offered(completed), offered(agree(tested()))]).toEqual([true, true, false, true]);
  });
});
