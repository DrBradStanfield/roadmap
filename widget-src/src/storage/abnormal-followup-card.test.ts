// @vitest-environment jsdom
// US-07 AC1p: the website's My health card after an abnormal result with no counted follow-up. Titles and text below are Brad's words, written by hand.
import { describe, expect, it, vi } from 'vitest';
import { countedScreenings } from '@roadmap/health-core/file-inputs';
import { readScreening } from '@roadmap/health-core/input-form';
import { computePlan, planPayload } from '@roadmap/health-core/plan';
import { plainSuggestion } from '@roadmap/health-core/plan-sections';
import type { RecordSession } from '@roadmap/health-core/record-session';
import { saveRecordScreening } from '@roadmap/health-core/record-writes';
import { computeReminderSchedule } from '@roadmap/health-core/reminder-schedule';
import { createEmptyFile, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { buildVisitReport, visitExtras } from '@roadmap/health-core/visit-report';
import { screenReader } from './record-screen';

vi.mock('../lib/build-flags', () => ({ SHOPIFY_SURFACE: false }));
vi.mock('../lib/market-country', () => ({ getMarketCountry: () => 'US', getPageSurface: () => 'doctor' }));

type Pairs = ReadonlyArray<readonly [string, string]>;
const NOW = new Date('2026-12-29T12:00:00Z');
const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString();
const TEXT = 'You recorded this result as abnormal. Add whether a follow-up is booked or done.';
// screening, method key, method, abnormal result, title.
const TESTS: ReadonlyArray<readonly [id: string, key: string, method: string, result: string, title: string]> = [
  ['breast', 'breast_frequency', 'annual', 'abnormal', 'Add what happened after your mammogram'],
  ['breast', 'breast_frequency', 'biennial', 'abnormal', 'Add what happened after your mammogram'],
  ['cervical', 'cervical_method', 'hpv_every_5yr', 'abnormal', 'Add what happened after your HPV test'],
  ['cervical', 'cervical_method', 'pap_every_3yr', 'abnormal', 'Add what happened after your Pap test'],
  ['cervical', 'cervical_method', 'other', 'abnormal', 'Add what happened after your cervical screening'],
  ['lung', 'lung_screening', 'annual_ldct', 'abnormal', 'Add what happened after your low-dose CT'],
  ['colorectal', 'colorectal_method', 'fit_annual', 'abnormal', 'Add what happened after your FIT test'],
  ['colorectal', 'colorectal_method', 'colonoscopy_10yr', 'abnormal', 'Add what happened after your colonoscopy'],
  ['colorectal', 'colorectal_method', 'other', 'abnormal', 'Add what happened after your colorectal screening'],
  ['dexa', 'dexa_screening', 'dexa_scan', 'osteoporosis', 'Add what happened after your DEXA scan'],
];
type Test = typeof TESTS[number];

const answer = (file: RoadmapFile, n: number, pairs: Pairs) => pairs.reduce((f, [key, value], i) => saveRecordScreening(f, key, value, at(n + i)), file);
function person(birthYear = 1960, sex: 'female' | 'male' | undefined = 'female', smoked: Pairs = [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']]) {
  const file = createEmptyFile({ deviceId: 'd', now: at(0) });
  return answer({ ...file, profile: { ...file.profile, sex, birthYear, birthMonth: 1, heightCm: 165 } }, 1, smoked);
}
const abnormal = ([id, key, method, result]: Test, file = person()) => answer(file, 5, [[key, method], [`${id}_last_date`, '2026-06'], [`${id}_result`, result]]);
const screen = (file: RoadmapFile) => screenReader(() => ({ file, recordRevision: 1, eraseIdentity: '' }) as unknown as RecordSession)(NOW, {});
/** Every line My health's row and sheet hold for this screening. */
const mine = (id: string, file: RoadmapFile) => {
  const { plan } = screen(file);
  return ('topics' in plan && plan.topics?.screenings || []).filter((g) => g.group === id).flatMap((g) => g.suggestions);
};
const titles = (id: string, file: RoadmapFile) => mine(id, file).map((s) => s.title);

describe.each(TESTS)('US-07 AC1p: %s, %s %s', (...test) => {
  const [id, , , , title] = test, bare = abnormal(test);
  const status = (value: string, date = '') => answer(bare, 20, [[`${id}_followup_status`, value], ...(date ? [[`${id}_followup_date`, date]] as const : [])]);

  it('no follow-up answer: one plain card, in the approved words', () => {
    expect(mine(id, bare)).toEqual([{ id: `screening-${id}-followup`, category: 'screening', priority: 'attention', title, description: TEXT }]);
    expect(plainSuggestion(mine(id, bare)[0])).toBe(true);
  });

  it.each([['agreed_not_having', ''], ['scheduled', '2027-03'], ['scheduled', '2026-08'], ['scheduled', ''], ['completed', '2026-08'], ['completed', '']])('"%s" %s: what My health showed before, no card', (value, date) => {
    expect(titles(id, status(value, date))).not.toContain(title);
  });

  it('"Not yet organized" keeps the card, also when a newer abnormal test follows', () => {
    expect(titles(id, status('not_organized'))).toEqual([title]);
    expect(titles(id, answer(status('not_organized'), 30, [[`${id}_last_date`, '2026-11'], [`${id}_result`, test[3]]]))).toEqual([title]);
    expect(titles(id, answer(status('not_organized'), 30, [[`${id}_followup_status`, 'scheduled'], [`${id}_followup_date`, '2027-03']]))).not.toContain(title);
  });

  it('a normal or awaited result, or the answer taken back: gone, then back', () => {
    for (const result of ['normal', 'awaiting']) expect(titles(id, answer(bare, 20, [[`${id}_result`, result]]))).not.toContain(title);
    expect(titles(id, answer(status('scheduled'), 30, [[`${id}_followup_status`, '']]))).toEqual([title]);
  });

  it('the PDF, the email reminder and the full plan (chat, connector) do not hold it', () => {
    const drawn = screen(bare);
    const others = [buildVisitReport(drawn, visitExtras(bare, NOW, drawn.myData.profile)), computeReminderSchedule(bare, NOW), planPayload(computePlan(bare, NOW))];
    for (const other of others) expect(JSON.stringify(other)).not.toMatch(/Add what happened after|booked or done/);
  });
});

it.each(TESTS)('US-07 AC1p: %s, %s %s: an answer that does not count for a newer abnormal test shows the card', (...test) => {
  const [id, , , result, title] = test, booked = [['scheduled', '2026-08'], ['scheduled', '']];
  // After "Completed", bowel asks the result again instead, and only with a month. Bone density keeps it.
  for (const [value, month] of [...booked, ...(id === 'dexa' ? [] : [['completed', '2026-08']]), ...(id === 'dexa' || id === 'colorectal' ? [] : [['completed', '']])]) {
    const before = answer(abnormal(test), 20, [[`${id}_followup_status`, value], ...(month ? [[`${id}_followup_date`, month]] as const : [])]);
    expect(titles(id, before)).not.toContain(title);
    expect(titles(id, answer(before, 30, [[`${id}_last_date`, '2026-11'], [`${id}_result`, result]])), `${value} ${month}`).toEqual([title]);
    if (value === 'scheduled') expect(titles(id, answer(before, 30, [[`${id}_followup_date`, '2026-11'], [`${id}_last_date`, '2026-11'], [`${id}_result`, result]])), 'booked in the test\'s own month').not.toContain(title);
  }
});

it('US-07 AC1p: each abnormal screening has its own card', () => {
  const file = ([TESTS[0], TESTS[5], TESTS[9]] as const).reduce((f, test) => abnormal(test, f), person());
  expect(['breast', 'lung', 'dexa'].map((id) => titles(id, file))).toEqual([[TESTS[0][4]], [TESTS[5][4]], [TESTS[9][4]]]);
});

it('US-07 AC1p: shown exactly where the full plan asks for the follow-up and nothing counts, whatever the age, sex, smoking or date', () => {
  let shown = 0, hidden = 0;
  const smoking: Pairs[] = [[], [['lung_smoking_history', 'never_smoked']], [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '10']], [['lung_smoking_history', 'current_smoker'], ['lung_pack_years', '30']]];
  for (const test of TESTS) for (const sex of ['female', 'male', undefined] as const) for (const age of [15, 24, 34, 39, 44, 49, 60, 66, 76, 81, 90]) for (const smoked of test[0] === 'lung' ? smoking : [[]]) for (const date of ['2026-06', '']) {
    const [id, , , , title] = test, file = answer(abnormal(test, person(2026 - age, sex, smoked)), 20, date ? [] : [[`${id}_last_date`, '']]);
    const asks = computePlan(file, NOW).results.suggestions.some((s) => s.id === `screening-${id}-followup` && /^(Organize|Discuss your new)/.test(s.title));
    const open = readScreening(countedScreenings(file.screenings, file.screeningHistory), `${id}_followup_status`) === '';
    const cards = mine(id, file);
    expect(cards.filter((c) => c.title === title).length, `${id} ${sex} ${age} ${JSON.stringify(smoked)} ${date}`).toBe(asks && open ? 1 : 0);
    if (asks && open) { shown++; expect(cards).toHaveLength(1); } else hidden++;
  }
  expect([shown > 50, hidden > 50]).toEqual([true, true]);
});
