// US-07 AC1f, AC1g: an abnormal colorectal, cervical or lung result keeps its whole follow-up at any age, and for
// lung at any pack-years (screening Change 7, Brad 2026-11-12). One table feeds every reader of the age rule.
// The expected words are read from the approved spec, docs/drafts/screening-words-2026-11-12.md, "## Change 7".
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { SUGGESTION_EVIDENCE } from './evidence';
import { fileScreeningRows } from './file-inputs';
import type { ApiScreening } from './mappings';
import { computePlan, planPayload } from './plan';
import { baseRecord } from './record-plan.fixtures';
import { computeRecordPlan } from './record-plan';
import { recordReminderSchedule } from './record-reminders';
import { recordScreeningForms } from './record-screening-form';
import { computeReminderSchedule } from './reminder-schedule';
import type { RoadmapFile } from './roadmap-file';
import { screeningAge } from './screening-rules';
import { isScreeningEligible } from './types';

const NOW = new Date('2026-12-15T12:00:00Z');
type Id = 'colorectal' | 'cervical' | 'lung';
type Answers = Record<string, string | number | undefined>;
const SMOKER = { lungSmokingHistory: 'former_smoker', lungPackYears: 30, lungScreening: 'annual_ldct' };
const BASE: Record<Id, Answers> = { colorectal: { colorectalMethod: 'fit_annual' }, cervical: { cervicalMethod: 'hpv_every_5yr' }, lung: SMOKER };
const METHOD: Record<Id, string> = { colorectal: 'colorectalMethod', cervical: 'cervicalMethod', lung: 'lungScreening' };
const METHOD_KEY: Record<Id, string> = { colorectal: 'colorectal_method', cervical: 'cervical_method', lung: 'lung_screening' };

const chain = (id: Id, last?: string, result = 'abnormal', status?: string, date?: string): Answers => ({
  ...BASE[id], [`${id}LastDate`]: last, [`${id}Result`]: result, [`${id}FollowupStatus`]: status, [`${id}FollowupDate`]: date,
});

/** What each reader says of one screening, for a person of `age` (born in `month`) at `now`. */
function read(id: Id, age: number, answers: Answers, { sex = 'female', now = NOW, month = 1 }: { sex?: 'male' | 'female'; now?: Date; month?: number } = {}) {
  const base = baseRecord({ sex, birthYear: 2026 - age, birthMonth: month });
  const file = JSON.parse(JSON.stringify({ ...base, screenings: { ...base.screenings, ...answers } })) as RoadmapFile;
  const mine = (s: { id: string }) => s.id.startsWith(`screening-${id}`);
  const plan = computePlan(file, now);
  const cards = plan.results.suggestions.filter(mine);
  const titles = cards.map((c) => c.title);
  // The connector's plan and the full chat context carry the same cards; the connector's due list is the email schedule.
  const payload = planPayload(plan);
  const words = (c: { title: string; description?: string }) => [c.title, c.description];
  expect(payload.suggestions.filter(mine).map(words)).toEqual(cards.map(words));
  const chat = buildChatContextJson(chatContextOf({ sex, heightCm: 180, birthYear: 2026 - age, birthMonth: month }, 'si', [], fileScreeningRows(file.screenings) as ApiScreening[], []), undefined, { now });
  expect(JSON.parse(chat!).currentSuggestions.filter(mine).map(words)).toEqual(cards.map(words));
  const due = computeReminderSchedule(file, now).filter((i) => i.category === `screening_${id}`).map((i) => i.dueAt);
  expect([...payload.due.overdue, ...payload.due.upcoming].filter((i) => i.category === `screening_${id}`).map((i) => i.dueAt)).toEqual(due);
  const fields = recordScreeningForms(file, now).screenings.flatMap((s) => s.groups).flatMap((g) => g.fields).map((f) => ('key' in f ? f.key : ''));
  return {
    cards: cards.map((c) => `[${c.priority}] ${c.title} :: ${c.description}`), titles, due,
    asksChoice: fields.includes(METHOD_KEY[id]), asks: fields.includes(`${id}_result`), asksFollowup: fields.includes(`${id}_followup_status`),
    uploads: isScreeningEligible(id, screeningAge({ birthYear: 2026 - age, birthMonth: month }, now), sex),
    // The iPhone and the web page draw the record plan, which has no follow-up cards (US-77 AC16) and its own ages (AC18).
    record: [...(computeRecordPlan(file, now)?.suggestions.filter(mine) ?? []), ...recordReminderSchedule(file, now).filter((i) => i.category === `screening_${id}`)],
  };
}

describe('US-07 AC1, US-17 AC15: cervical screening after follow-up', () => {
  const pap = { ...chain('cervical', '2023-01', 'abnormal', 'completed', '2025-06'), cervicalMethod: 'pap_every_3yr' };

  it.each([
    ['pap_every_3yr', '2023-01'], ['hpv_self_every_3yr', '2023-01'],
    ['hpv_every_5yr', '2021-01'], ['cotest_every_5yr', '2021-01'], ['other', '2025-01'],
  ])('%s counts from the follow-up even when the routine date comes first', (cervicalMethod, cervicalLastDate) => {
    const out = read('cervical', 45, { ...pap, cervicalMethod, cervicalLastDate });
    expect(out.cards.join()).toContain('Jun 2026');
    expect(out.due).toEqual(['2026-06-01']);
    expect(out.record).toMatchObject([{ description: expect.stringContaining('Jun 2026') }, { dueAt: '2026-06-01' }]);
  });

  it('a newer normal Pap test starts its own three years', () => {
    const out = read('cervical', 45, { ...pap, cervicalLastDate: '2025-11', cervicalResult: 'normal' });
    expect(out.cards.join()).toContain('Nov 2028');
    expect(out.due).toEqual(['2028-11-01']);
    expect(out.record).toMatchObject([{ description: expect.stringContaining('Nov 2028') }, { dueAt: '2028-11-01' }]);
  });

  it('a follow-up before the abnormal test leaves the follow-up open', () => {
    expect(read('cervical', 45, { ...pap, cervicalFollowupDate: '2022-12' })).toMatchObject({
      titles: ['Organize colposcopy'], due: ['2023-01-01'], record: [],
    });
  });

  it('without a last test date the follow-up alone gives no due date', () => {
    expect(read('cervical', 45, { ...pap, cervicalLastDate: undefined })).toMatchObject({ due: [], record: [] });
  });
});

// [screening, a routine age, the ages outside it, answers that take it outside, each state's card title and reminder day]
const TABLE: Array<[Id, number, number[], Answers, Array<[status: string | undefined, last: string, date: string | undefined, title: string, due: string[]]>]> = [
  ['colorectal', 75, [76, 86, 95], {}, [
    [undefined, '2026-04', undefined, 'Organize colonoscopy', ['2026-04-01']],
    ['not_organized', '2026-04', undefined, 'Organize colonoscopy', ['2026-04-01']],
    ['scheduled', '2026-04', '2027-02', 'Colorectal follow-up scheduled', ['2026-07-01']],
    ['completed', '2026-04', '2026-07', 'Colorectal screening up to date', ['2029-07-01']],
    ['completed', '2022-01', '2022-02', 'Colonoscopy overdue', ['2025-02-01']],
    ['completed', '2026-04', undefined, 'Add your colonoscopy date', []],
  ]],
  ['cervical', 65, [66, 95], {}, [
    [undefined, '2026-04', undefined, 'Organize colposcopy', ['2026-04-01']],
    ['scheduled', '2026-04', '2027-02', 'Cervical follow-up scheduled', ['2026-07-01']],
    ['completed', '2026-04', '2026-07', 'Cervical screening up to date', ['2027-07-01']],
    ['completed', '2022-01', '2022-02', 'Cervical screening overdue', ['2023-02-01']],
    ['completed', '2026-04', undefined, 'Add your colposcopy date', ['2027-04-01']],
  ]],
  ...([[80, [81, 95], {}], [60, [60], { lungPackYears: 15 }], [60, [60], { lungPackYears: undefined }]] as Array<[number, number[], Answers]>).map(
    ([within, ages, outside]): (typeof TABLE)[number] => ['lung', within, ages, outside, [
      [undefined, '2026-04', undefined, 'Organize follow-up imaging', ['2026-04-01']],
      ['scheduled', '2026-04', '2027-02', 'Lung follow-up scheduled', ['2026-07-01']],
      ['completed', '2026-04', '2026-07', 'Lung screening up to date', ['2027-07-01']],
      ['completed', '2022-01', '2022-02', 'Lung screening overdue', ['2023-02-01']],
      ['completed', '2026-04', undefined, 'Add your follow-up scan date', ['2027-04-01']],
    ]]),
];
const ROWS = TABLE.flatMap(([id, within, ages, outside, states]) => ages.flatMap((age) =>
  states.map(([status, last, date, title, due]) => ({ id, within, age, outside, status, last, date, title, due }))));

describe('US-07 AC1f, AC1g: an abnormal result keeps its whole follow-up at any age', () => {
  it.each(ROWS)('$id at $age $outside: $status, last $last, follow-up $date', ({ id, within, age, outside, status, last, date, title, due }) => {
    const answers = chain(id, last, 'abnormal', status, date);
    const out = read(id, age, { ...answers, ...outside });
    expect(out).toMatchObject({ titles: [title], due, asks: true, asksFollowup: true, uploads: true, record: [] });
    expect(out.cards).toEqual(read(id, within, answers).cards); // the words inside the routine ages
  });

  it('a completed follow-up dates the reminder as its card, not by the routine interval', () => {
    const other = { ...chain('cervical', '2026-04', 'abnormal', 'completed', '2026-07'), cervicalMethod: 'other' };
    expect(read('cervical', 66, other).due).toEqual(['2027-07-01']);
    expect(read('cervical', 65, other).due).toEqual(['2027-07-01']);
  });

  it.each([['colorectal', 76, 34], ['cervical', 66, 24], ['lung', 81, 49]] as const)('%s: the routine rules stand without an abnormal, dated, started test', (id, past, below) => {
    const none = { titles: [], due: [] };
    for (const result of ['normal', 'awaiting']) {
      expect(read(id, past, chain(id, '2026-04', result)), result).toMatchObject({ ...none, asks: true, asksFollowup: false });
    }
    const abnormal = chain(id, '2026-04');
    expect(read(id, past, { ...abnormal, [METHOD[id]]: 'not_yet_started' })).toMatchObject(none);
    expect(read(id, past, { ...abnormal, [METHOD[id]]: undefined })).toMatchObject(none);
    expect(read(id, past, chain(id, undefined, 'abnormal', 'completed', '2026-07'))).toMatchObject(none);
    expect(read(id, below, abnormal)).toMatchObject({ ...none, asks: false });
  });

  // Brad 2026-12-24: "the lung rule (questions stay for any stored answer)". One table for all three, lung included.
  const STORED: Array<[string, (id: Id) => Answers, asked: boolean]> = [
    ['a result awaited', (id) => chain(id, '2026-04', 'awaiting'), true],
    ['a normal result', (id) => chain(id, '2026-04', 'normal'), true],
    ['a date and no result', (id) => ({ ...BASE[id], [`${id}LastDate`]: '2026-04' }), true],
    ['only an old test', (id) => chain(id, '2009-05', 'normal'), true],
    ['the method alone', (id) => BASE[id], true],
    ['"Not yet started"', (id) => ({ ...BASE[id], [METHOD[id]]: 'not_yet_started' }), true],
    ['an abnormal result with no method', (id) => ({ ...BASE[id], [METHOD[id]]: undefined, [`${id}Result`]: 'abnormal' }), true],
    ['nothing', (id) => ({ ...BASE[id], [METHOD[id]]: undefined }), false],
    ['a date with no method', (id) => ({ ...chain(id, '2026-04', 'normal'), [METHOD[id]]: undefined }), false],
    ['a method this app does not know', (id) => ({ ...BASE[id], [METHOD[id]]: 'something_else' }), false],
  ];
  it.each(STORED)('past the upper age, %s stored: the three screenings show or hide their questions alike, with no card or reminder', (_what, answers, asked) => {
    for (const [id, ages] of [['colorectal', [76, 86, 95]], ['cervical', [66, 95]], ['lung', [81, 95]]] as const) {
      for (const age of ages) expect(read(id, age, answers(id)), `${id} ${age}`).toMatchObject({ asksChoice: asked, titles: [], due: [], record: [] });
    }
  });

  it('the lower age and sex still gate a stored answer', () => {
    for (const [id, below] of [['colorectal', 34], ['cervical', 24], ['lung', 49]] as const) expect(read(id, below, chain(id, '2026-04', 'normal')).asksChoice, id).toBe(false);
    expect(read('cervical', 66, chain('cervical', '2026-04', 'normal'), { sex: 'male' }).asksChoice).toBe(false);
  });

  it('sex and smoking history still gate it', () => {
    expect(read('cervical', 66, chain('cervical', '2026-04'), { sex: 'male' })).toMatchObject({ titles: [], due: [], asks: false });
    expect(read('lung', 81, { ...chain('lung', '2026-04'), lungSmokingHistory: 'never_smoked' })).toMatchObject({ titles: [], due: [], asks: false });
  });

  const zone = process.env.TZ;
  afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  it.each(['America/Los_Angeles', 'UTC', 'Pacific/Auckland'])('%s: either side of the birthday month the follow-up stays and the routine card ends', (tz) => {
    process.env.TZ = tz;
    for (const [id, turns] of [['colorectal', 76], ['cervical', 66], ['lung', 81]] as const) {
      for (const [at, routine] of [['2026-11-30T23:30:00Z', 1], ['2026-12-01T00:30:00Z', 0]] as const) {
        const who = { now: new Date(at), month: 12 };
        expect(read(id, turns, chain(id, '2026-04'), who), `${id} ${at}`).toMatchObject({ titles: [expect.stringContaining('Organize')], due: ['2026-04-01'], asksFollowup: true });
        const normal = read(id, turns, chain(id, '2026-04', 'normal'), who);
        expect([normal.titles.length, normal.due.length], `${id} ${at}`).toEqual([routine, routine]);
      }
    }
  });
});

describe('US-07 AC1g: the approved words (Change 7)', () => {
  const text = (p: string) => readFileSync(join(__dirname, '../../..', p), 'utf8');
  const spec = text('docs/drafts/screening-words-2026-11-12.md');
  const change7 = spec.slice(spec.indexOf('## Change 7 '), spec.indexOf('## Change 8 ')).split('\n');
  const quoted = (prefix: string) => [...change7.find((l) => l.startsWith(prefix))!.matchAll(/"([^"]*)"/g)].map((m) => m[1]);

  it('the algorithm, the reasons and the page say them, and the lines they replace are gone', () => {
    const algorithm = text('health_roadmap_algorithm.md'), page = text('roadmap_text.html');
    expect(algorithm).toContain(`\n${quoted('"Follow-up at any age')[0]}\n`);
    expect(algorithm).not.toContain('Lung follow-up: once');
    expect(SUGGESTION_EVIDENCE['screening-colorectal'].reason).toContain(quoted('- `screening-colorectal`')[0]);
    const [cervical, label] = quoted('- `screening-cervical`');
    expect(SUGGESTION_EVIDENCE['screening-cervical'].reason).toContain(cervical);
    expect(SUGGESTION_EVIDENCE['screening-cervical'].references).toContainEqual({ label, url: 'https://doi.org/10.3322/caac.21628' });
    const lung = quoted('- `screening-lung`'), after80 = quoted('- Lung "After Age 80"');
    expect(SUGGESTION_EVIDENCE['screening-lung'].reason).toContain(lung[1]);
    expect(SUGGESTION_EVIDENCE['screening-lung'].reason).not.toContain(lung[0]);
    const section = (from: string, to: string) => page.slice(page.indexOf(from), page.indexOf(to));
    expect(section('Age 76-85:', 'Age 86 and above:')).toContain(`>${quoted('- Colorectal "Age 76-85"')[1]}</li>`);
    expect(section('After Age 80:', 'Prostate Cancer:')).toContain(`>${after80[2]}</li>`);
    expect(page).not.toContain(after80[1]);
    expect(page.slice(page.indexOf('id="changelog"'))).toContain(`December 2026: ${quoted('- Changelog:')[0]}</li>`);
  });
});
