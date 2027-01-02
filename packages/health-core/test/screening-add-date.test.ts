// US-07 AC1m: a chosen test with no last date gets a card that asks for the date.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { phoneReminders } from '../../../ios/engine/reminders';
import { screenCallers } from './record-screen.test-helpers';
import { buildChatContextJson, chatContextOf } from '../src/chat-context';
import { fileScreeningRows, screeningFieldName } from '../src/file-inputs';
import { screeningForm } from '../src/input-form';
import { computePlan, planPayload } from '../src/plan';
import { baseRecord } from '../src/record-plan.fixtures';
import { computeRecordPlan } from '../src/record-plan';
import { recordReminderSchedule } from '../src/record-reminders';
import { computeReminderSchedule } from '../src/reminder-schedule';
import type { RoadmapFile } from '../src/roadmap-file';
import { ruleOf, type ScreeningId } from '../src/screening-rules';
import { setScreening } from '../src/state-edits';

const NOW = new Date('2026-10-15T12:00:00Z');
type Answers = Record<string, unknown>;
// screening, method key, method, the name the card prints, whether My health shows the card.
const ROWS: Array<[ScreeningId, string, string, string, boolean]> = [
  ['colorectal', 'colorectalMethod', 'fit_annual', 'FIT test', true],
  ['colorectal', 'colorectalMethod', 'colonoscopy_10yr', 'colonoscopy', true],
  ['colorectal', 'colorectalMethod', 'other', 'colorectal screening', false],
  ['breast', 'breastFrequency', 'annual', 'mammogram', true],
  ['breast', 'breastFrequency', 'biennial', 'mammogram', true],
  ['cervical', 'cervicalMethod', 'hpv_every_5yr', 'HPV test', true],
  ['cervical', 'cervicalMethod', 'hpv_self_every_3yr', 'self-collected HPV test', true],
  ['cervical', 'cervicalMethod', 'cotest_every_5yr', 'HPV and Pap co-test', true],
  ['cervical', 'cervicalMethod', 'pap_every_3yr', 'Pap test', true],
  ['cervical', 'cervicalMethod', 'other', 'cervical screening', false],
  ['lung', 'lungScreening', 'annual_ldct', 'low-dose CT', true],
  ['dexa', 'dexaScreening', 'dexa_scan', 'DEXA scan', false],
];
const person = (s: Answers, age = 65, sex: 'female' | 'male' = 'female'): RoadmapFile => {
  const file = baseRecord({ sex, birthYear: 2026 - age, birthMonth: 1 });
  return { ...file, screenings: { ...file.screenings, lungSmokingHistory: 'former_smoker', lungPackYears: 25, ...s } as RoadmapFile['screenings'] };
};
const of = (id: string, list: Array<{ id: string; priority: string; title: string; description?: string }>) =>
  list.filter((c) => c.id.startsWith(`screening-${id}`)).map((c) => `${c.id} [${c.priority}] ${c.title} :: ${c.description}`);
const full = (id: string, f: RoadmapFile) => of(id, computePlan(f, NOW).results.suggestions);
const record = (id: string, f: RoadmapFile) => of(id, computeRecordPlan(f, NOW)!.suggestions);
const dateOnly = (id: string, name: string) => words(id, name).replace(/ If you haven't had one yet.*/, '');
const words = (id: string, name: string) => `screening-${id}-date [attention] Add the date of your last ${name} :: You've chosen how you screen, but not when you last did it. `
  + `Add the month of your last ${name} to see when the next one is due. If you haven't had one yet, choose "Not yet started".`;

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterAll(() => { vi.useRealTimers(); });

it.each(ROWS)('US-07 AC1m %s, %s %s: "%s" in the plan, the connector, the chat\'s plan and (when %s) My health', (id, key, method, name, onRecord) => {
  const file = person({ [key]: method }), plan = computePlan(file, NOW), mine = onRecord ? [words(id, name)] : [];
  const { sex, heightCm, birthYear, birthMonth } = file.profile;
  const chat = JSON.parse(buildChatContextJson(chatContextOf({ sex, heightCm, birthYear, birthMonth }, 'si', [], fileScreeningRows(file.screenings), []))!);
  expect([full(id, file), of(id, chat.currentSuggestions), record(id, file)]).toEqual([[words(id, name)], [words(id, name)], mine]);
  expect(JSON.stringify(planPayload(plan))).toContain(`Add the date of your last ${name}`);
  for (const { draw } of screenCallers(NOW.toISOString(), 'date-card')) {
    const screen = draw(JSON.stringify(file)).plan;
    expect(of(id, ('topics' in screen && screen.topics?.screenings.find((r) => r.group === id)?.suggestions) || [])).toEqual(mine);
  }
  expect(plan.results.suggestions.find((c) => c.id === `screening-${id}-date`)!.reason).toBeTruthy();
  expect(computeRecordPlan(file, NOW)!.suggestions.filter((c) => c.id === `screening-${id}-date`).every((c) => 'authority' in c && c.guidelines?.length)).toBe(true);
});

it.each(ROWS)('US-07 AC1m %s, %s %s: a date or "Not yet started" ends it, and it sets no reminder', (id, key, method) => {
  const fields = screeningForm(65, 'female', person({ [key]: method }).screenings).flatMap((s) => s.groups).find((g) => g.id === id)!.fields;
  expect(fields.flatMap((f) => (f.kind === 'choice' ? f.options.map((o) => o.label) : []))).toContain('Not yet started');
  for (const s of [{ [key]: method, [`${id}LastDate`]: '2026-04' }, { [key]: 'not_yet_started' }, {}]) {
    expect([...full(id, person(s)), ...record(id, person(s))].join()).not.toContain('Add the date of your last');
  }
  for (const schedule of [computeReminderSchedule, recordReminderSchedule]) {
    expect(schedule(person({ [key]: method }), NOW)).toEqual(schedule(person({ [key]: 'not_yet_started' }), NOW));
  }
});

it.each(ROWS)('US-17 AC15 #1903: %s %s %s without a last date follows the full plan', (id, key, method, name) => {
  const result = ruleOf(id).result!.options.find((o) => o.followup)!.value;
  const dates = (file: RoadmapFile) => [computeReminderSchedule(file, NOW), phoneReminders(file, NOW).upcoming].map((items) =>
    items.filter((item) => item.category === `screening_${id}`).map((item) => item.dueAt));
  for (const status of ['not_organized', 'scheduled', 'completed']) {
    const file = person({ [key]: method, [`${id}Result`]: result, [`${id}FollowupStatus`]: status, [`${id}FollowupDate`]: '2025-03' });
    if (id === 'dexa' && status === 'completed') {
      expect(full(id, file)).toEqual([expect.stringContaining('was due Mar 2026')]);
      expect(dates(file)).toEqual([['2026-03-01'], ['2026-03-01']]);
    } else {
      if (id !== 'dexa') expect(full(id, file)).toEqual(id === 'colorectal' && status === 'completed' ? [] : [dateOnly(id, name)]);
      expect(dates(file)).toEqual([[], []]);
    }
  }
});

it('US-17 AC15 #1903, US-77 AC18: before the phone\'s own ages a reviewed bone density reaches email alone', () => {
  const file = person({ dexaScreening: 'dexa_scan', dexaResult: 'osteoporosis', dexaFollowupStatus: 'completed', dexaFollowupDate: '2025-03' }, 60);
  const due = (items: Array<{ category: string; dueAt: string }>) => items.filter((item) => item.category === 'screening_dexa').map((item) => item.dueAt);
  expect([due(computeReminderSchedule(file, NOW)), due(phoneReminders(file, NOW).upcoming)]).toEqual([['2026-03-01'], []]);
});

it('US-17 AC15 #1903: a future scan month is missing and the dated review still sets the due month', () => {
  const file = person({ dexaScreening: 'dexa_scan', dexaLastDate: '2026-11', dexaResult: 'osteoporosis',
    dexaFollowupStatus: 'completed', dexaFollowupDate: '2026-03' });
  expect(full('dexa', file)).toEqual([expect.stringContaining('next screening due Mar 2027')]);
  for (const items of [computeReminderSchedule(file, NOW), phoneReminders(file, NOW).upcoming]) {
    expect(items.find((item) => item.category === 'screening_dexa')?.dueAt).toBe('2027-03-01');
  }
});

it('US-17 AC15 #1903: no PSA or endometrial reminder without a test date', () => {
  for (const schedule of [computeReminderSchedule, recordReminderSchedule]) {
    const male = person({ prostateDiscussion: 'will_screen' }, 60, 'male');
    expect(full('prostate', male)).toEqual([]);
    expect(schedule(male, NOW).map((item) => item.category)).not.toContain('screening_prostate');
    const female = person({ endometrialAbnormalBleeding: 'yes_need_to_report' });
    expect(full('endometrial', female).length).toBeGreaterThan(0);
    expect(schedule(female, NOW).map((item) => item.category)).not.toContain('screening_endometrial');
  }
});

it('US-07 AC1m: for any result, follow-up and dates, no other card for that screening shows with it', () => {
  let shown = 0;
  for (const [id, key, method] of ROWS) for (const result of [undefined, ...ruleOf(id).result!.options.map((o) => o.value)]) {
    for (const status of [undefined, 'not_organized', 'scheduled', 'completed']) for (const followup of [undefined, '2026-05']) for (const show of [full, record]) {
      const cards = (last?: string) => show(id, person({ [key]: method, [`${id}Result`]: result, [`${id}LastDate`]: last, [`${id}FollowupStatus`]: status, [`${id}FollowupDate`]: followup }));
      const undated = cards(), asks = undated.some((c) => c.includes('Add the date of your last'));
      if (asks) expect(undated).toHaveLength(1);
      expect(undated.join()).not.toContain('Add your colonoscopy date');
      for (const last of ['2026-04', '2010-04']) expect(cards(last).join()).not.toContain('Add the date of your last');
      // A month the plan cannot use reads as no date.
      // A bone scan's review booked for a month before it is not that scan's (AC1j (xi)), a month after today included.
      const earlier = id === 'dexa' && result === 'osteoporosis' && status === 'scheduled' && !!followup && show === full;
      for (const last of ['2026-11', '2026']) expect(cards(last)).toEqual(earlier && last === '2026-11' ? [expect.stringContaining('[urgent] Organize treatment review')] : undated);
      shown += Number(asks);
    }
  }
  expect(shown).toBeGreaterThan(100);
});

it('US-07 AC1m: stored results with no last date', () => {
  const fit = { colorectalMethod: 'fit_annual', colorectalResult: 'abnormal' }, dexa = { dexaScreening: 'dexa_scan' };
  const done = { colorectalResult: 'abnormal', colorectalFollowupStatus: 'completed' };
  // The date brings the urgent card back. My health shows no follow-up card.
  expect([full('colorectal', person(fit)), record('colorectal', person(fit))]).toEqual([[dateOnly('colorectal', 'FIT test')], []]);
  expect(full('colorectal', person({ ...fit, colorectalLastDate: '2026-04' })).join()).toContain('[urgent] Organize colonoscopy');
  // On the colonoscopy schedule the next test is not the chosen one.
  for (const colorectalMethod of ['fit_annual', 'colonoscopy_10yr', 'other']) for (const colorectalFollowupDate of [undefined, '2025-06']) {
    const file = person({ ...done, colorectalMethod, colorectalFollowupDate });
    expect([...full('colorectal', file), ...record('colorectal', file)].join()).not.toContain('Add the date');
  }
  expect(full('dexa', person({ ...dexa, dexaResult: 'osteoporosis' })).join()).toContain('[urgent] Organize treatment review');
  expect(full('dexa', person({ ...dexa, dexaResult: 'osteoporosis', dexaFollowupStatus: 'completed' }))).toEqual([dateOnly('dexa', 'DEXA scan')]);
  expect(full('dexa', person({ ...dexa, dexaResult: 'awaiting' }))).toEqual([]);
});

it.each(ROWS)('US-07 AC1m %s, %s %s: with a result that opens a follow-up the card leaves out "Not yet started", which would erase it', (id, key, method, name) => {
  const result = ruleOf(id).result!.options.find((o) => 'followup' in o && o.followup)?.value ?? 'abnormal';
  const cards = [undefined, 'not_organized', 'scheduled', 'completed'].flatMap((status) => full(id, person({ [key]: method, [`${id}Result`]: result, [`${id}FollowupStatus`]: status })))
    .filter((c) => c.includes('Add the date of your last'));
  expect(cards.length).toBeGreaterThan(0);
  expect(new Set(cards)).toEqual(new Set([dateOnly(id, name)]));
});

it.each(ROWS)('US-07 AC1m, AC1l %s, %s %s: "Not having it" with no last date shows the date card (bone density its urgent card), and adding the date asks about the follow-up again', (id, _key, method, name) => {
  const { choice, result } = ruleOf(id), bad = result!.options.find((o) => o.followup)!.value, at = (minute: number) => `2026-10-14T10:0${minute}:00.000Z`;
  const agreed = [[choice.key, method], [`${id}_last_date`, '2026-04'], [`${id}_result`, bad], [`${id}_followup_status`, 'agreed_not_having']].reduce((f, [k, v], i) => setScreening(f, k, v, at(i)), person({}));
  const undated = setScreening(agreed, `${id}_last_date`, '', at(5)), dated = setScreening(undated, `${id}_last_date`, '2026-05', at(6));
  const asked = (f: RoadmapFile) => fileScreeningRows(f.screenings).find((r) => r.screeningKey === `${id}_followup_status`)?.value;
  expect([full(id, agreed), asked(agreed)]).toEqual([[expect.stringMatching(/\[info\] .*: decided with your doctor ::/)], 'agreed_not_having']);
  const urgent = [expect.stringContaining(`screening-${id}-followup [urgent] Organize `)];
  expect([full(id, undated), asked(undated)]).toEqual([id === 'dexa' ? urgent : [dateOnly(id, name)], undefined]);
  // The file keeps the word, but it no longer counts.
  expect([full(id, dated), asked(dated), (dated.screenings as unknown as Answers)[screeningFieldName(`${id}_followup_status`)]]).toEqual([urgent, undefined, 'agreed_not_having']);
});

// [screening, sex, answers, ages with the card on the plan, on My health], over every age from 18 to 100.
it.each<[ScreeningId, 'female' | 'male', Answers, string, string]>([
  ['colorectal', 'male', { colorectalMethod: 'colonoscopy_10yr' }, '35-75', '45-75'],
  ['breast', 'female', { breastFrequency: 'annual' }, '40-100', '40-100'], ['breast', 'male', { breastFrequency: 'annual' }, '', ''],
  ['cervical', 'female', { cervicalMethod: 'pap_every_3yr' }, '25-65', '25-65'],
  ['lung', 'male', { lungScreening: 'annual_ldct', lungPackYears: 20 }, '50-80', '50-80'], ['lung', 'male', { lungScreening: 'annual_ldct', lungPackYears: 19 }, '', ''],
  ['dexa', 'female', { dexaScreening: 'dexa_scan' }, '50-100', ''], ['dexa', 'male', { dexaScreening: 'dexa_scan' }, '60-100', ''],
  ['prostate', 'male', { prostateDiscussion: 'will_screen' }, '', ''],
])('US-07 AC1m %s, %s %j: ages "%s" on the plan, "%s" on My health', (id, sex, s, plan, mine) => {
  const ages = (show: typeof full) => {
    const all = Array.from({ length: 83 }, (_, i) => i + 18).filter((age) => show(id, person(s, age, sex)).some((c) => c.startsWith(`screening-${id}-date`)));
    if (all.length) expect(all).toHaveLength(all.at(-1)! - all[0] + 1);
    return all.length ? `${all[0]}-${all.at(-1)}` : '';
  };
  expect([ages(full), ages(record)]).toEqual([plan, mine]);
});

it.each([
  ['cervical', 'cervicalMethod', 'hpv_every_5yr', 'colposcopy'], ['cervical', 'cervicalMethod', 'pap_every_3yr', 'colposcopy'],
  ['cervical', 'cervicalMethod', 'hpv_self_every_3yr', 'follow-up cervical test'], ['cervical', 'cervicalMethod', 'cotest_every_5yr', 'colposcopy'],
  ['cervical', 'cervicalMethod', 'other', 'colposcopy'], ['lung', 'lungScreening', 'annual_ldct', 'follow-up scan'],
] as const)('US-07 AC1n: %s on %s %s, completed with no month, asks for the %s date and never reads as up to date', (id, key, method, test) => {
  const answers: Answers = { [key]: method, [`${id}LastDate`]: '2026-06', [`${id}Result`]: 'abnormal', [`${id}FollowupStatus`]: 'completed' };
  const cards = (more: Answers = {}) => computePlan(person({ ...answers, ...more }), NOW).results.suggestions
    .filter((s) => s.id.startsWith(`screening-${id}`)).map((s) => [s.id, s.priority, s.title, s.description]);
  const ask = [[`screening-${id}-followup`, 'attention', `Add your ${test} date`,
    `You've marked your ${test} as done. Add the month it was done to see when your next screening is due.`]];
  expect(cards()).toEqual(ask);
  expect(cards({ [`${id}FollowupDate`]: 'junk' })).toEqual(ask);
  expect(cards({ [`${id}FollowupDate`]: '2026-07' })[0][2]).toMatch(/up to date$/);
});
