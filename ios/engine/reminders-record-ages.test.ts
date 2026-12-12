// US-77 (Brad 2026-12-10): the iPhone's routine screening reminders follow the record's ages, the named authority's
// age and sex range for each screening (health-core record-screening.ts RECORD_SCREENING_ROWS), so a routine reminder
// goes only where the record shows that screening's card. Follow-up reminders (after a result that opens a follow-up,
// and a raised PSA's repeat) are left out (US-77 AC17). The web's schedule (computeReminderSchedule's default) is
// unchanged.
import { describe, expect, it } from 'vitest';
import { phoneReminders } from './reminders';
import { remindersJson } from './entry';
import { newRecord } from './my-data';
import { computeReminderSchedule, followupKinds } from '../../packages/health-core/src/reminder-schedule';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { computeRecordPlan } from '../../packages/health-core/src/record-plan';
import { recordGoldenRecords, recordGrid } from '../../packages/health-core/src/record-plan.fixtures';
import { migrateFile } from '../../packages/health-core/src/migrate';
import { RECORD_SCREENING_ROWS, recordScreeningApplies } from '../../packages/health-core/src/record-screening';
import { screeningAge } from '../../packages/health-core/src/screening-rules';
import { birthInBounds } from '../../packages/health-core/src/calc-basic';
import { screeningsToInputs } from '../../packages/health-core/src/screening-inputs';
import { fileScreeningRows } from '../../packages/health-core/src/file-inputs';

const NOW = '2026-10-15T08:00:00.000';
const at = new Date(NOW);

function person(sex: 'male' | 'female', birthYear: number, screenings: Record<string, unknown>, psa?: { value: number; day: string }): RoadmapFile {
  const file = newRecord(NOW, 'phone', 'en-NZ', 'UTC');
  return {
    ...file,
    profile: { ...file.profile, sex, birthYear, birthMonth: 1 },
    screenings: { ...file.screenings, ...screenings } as RoadmapFile['screenings'],
    measurements: psa ? [{ id: 'psa', metricType: 'psa', value: psa.value, recordedAt: `${psa.day}T00:00:00.000Z`, createdAt: `${psa.day}T00:00:00.000Z`, status: 'active' } as RoadmapFile['measurements'][number]] : [],
  };
}
const door = (file: RoadmapFile) => JSON.parse(remindersJson(JSON.stringify(file), NOW, 'phone', '{}')) as ReturnType<typeof phoneReminders>;
const categories = (items: Array<{ category: string }>) => items.map((i) => i.category).sort();
const web = (file: RoadmapFile) => computeReminderSchedule(file, at);

describe('routine screening reminders follow the record\'s ages (US-77)', () => {
  it.each([
    ['a man of 40 with a FIT recorded', person('male', 1986, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01' }), 'screening_colorectal'],
    ['a woman of 55 with a normal DEXA in 2021-05', person('female', 1971, { dexaScreening: 'dexa_scan', dexaLastDate: '2021-05', dexaResult: 'normal' }), 'screening_dexa'],
    ['a man of 72 who chose PSA screening', person('male', 1954, { prostateDiscussion: 'will_screen' }, { value: 1.2, day: '2025-06-10' }), 'screening_prostate'],
  ])('%s gets no routine reminder for it on the iPhone; the web\'s schedule keeps it', (_name, file, category) => {
    expect(categories(web(file))).toContain(category);
    expect(categories(door(file).upcoming)).not.toContain(category);
    expect(door(file).notifications.flatMap((n) => n.categories)).not.toContain(category);
  });

  it.each([
    ['a man of 56 with a FIT and a PSA', person('male', 1970, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01', prostateDiscussion: 'will_screen' }, { value: 1.2, day: '2025-06-10' })],
    ['a woman of 60 with a colonoscopy and a mammogram', person('female', 1966, { colorectalMethod: 'colonoscopy_10yr', colorectalLastDate: '2020-03', breastFrequency: 'biennial', breastLastDate: '2023-06', cervicalMethod: 'hpv_every_5yr', cervicalLastDate: '2022-02' })],
    ['a woman of 68 who smoked, with a CT and a DEXA', person('female', 1958, { lungSmokingHistory: 'former_smoker', lungPackYears: 30, lungScreening: 'annual_ldct', lungLastDate: '2026-02', dexaScreening: 'dexa_scan', dexaLastDate: '2025-01', dexaResult: 'osteopenia' })],
  ])('inside the record\'s ranges the reminders are main\'s: %s', (_name, file) => {
    expect(door(file).upcoming.map(({ category, dueAt }) => [category, dueAt]).sort())
      .toEqual(web(file).map(({ category, dueAt }) => [category, dueAt]).sort());
  });

  it.each([
    ['a man of 40 with an abnormal FIT, follow-up not organized', person('male', 1986, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-09', colorectalResult: 'abnormal', colorectalFollowupStatus: 'not_organized' }), 'screening_colorectal'],
    ['a man of 72 with a raised PSA', person('male', 1954, { prostateDiscussion: 'will_screen' }, { value: 6, day: '2026-04-10' }), 'screening_prostate'],
    ['a woman of 55 with osteoporosis, follow-up scheduled', person('female', 1971, { dexaScreening: 'dexa_scan', dexaLastDate: '2026-03', dexaResult: 'osteoporosis', dexaFollowupStatus: 'scheduled' }), 'screening_dexa'],
  ])('US-77 AC17: follow-up reminders are left out on the iPhone; the web keeps them: %s', (_name, file, category) => {
    expect(web(file).find((i) => i.category === category)).toBeDefined();
    expect(door(file).upcoming.find((i) => i.category === category)).toBeUndefined();
    expect(door(file).notifications.flatMap((n) => n.categories)).not.toContain(category);
  });

  it('a first-seen day kept for a reminder now left out is dropped, and nothing else changes', () => {
    const file = person('male', 1986, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01' });
    const kept = { 'screening_colorectal:organize:2026-01-01': '2026-02-01' };
    const out = JSON.parse(remindersJson(JSON.stringify(file), NOW, 'phone', JSON.stringify(kept)));
    expect(out.firstSeen ?? {}).toEqual({});
    expect(categories(out.upcoming)).toEqual(categories(door(file).upcoming));
  });

  it('a record with nothing else due still gets the annual check-in once a screening reminder is left out', () => {
    const file = person('male', 1986, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01' });
    expect(categories(door(file).upcoming)).toContain('annual_checkin');
  });

  // A completed follow-up shows no card in the record (US-77 AC16), so its reminder follows the record's ages: outside
  // them it goes, as a routine one does; the web keeps it.
  it.each([
    ['a man of 40, abnormal FIT 2024-01, colonoscopy done 2024-03', person('male', 1986, { colorectalMethod: 'fit_annual', colorectalLastDate: '2024-01', colorectalResult: 'abnormal', colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2024-03' }), 'screening_colorectal', 'screening-colorectal-followup'],
    ['a woman of 55, osteoporosis 2024-01, follow-up done 2024-03', person('female', 1971, { dexaScreening: 'dexa_scan', dexaLastDate: '2024-01', dexaResult: 'osteoporosis', dexaFollowupStatus: 'completed', dexaFollowupDate: '2024-03' }), 'screening_dexa', 'screening-dexa-followup'],
  ])('%s: the record shows no follow-up card, and outside the record\'s ages the reminder goes', (_name, file, category, card) => {
    const withHeight = { ...file, profile: { ...file.profile, heightCm: 170 } };
    expect(computeRecordPlan(withHeight, at)?.suggestions.map((x) => x.id)).not.toContain(card);
    expect(web(withHeight).find((i) => i.category === category)).toBeDefined();
    expect(door(withHeight).upcoming.find((i) => i.category === category)).toBeUndefined();
  });
});

// Every screening card in the record plan has its reminder where the schedule makes one; no routine reminder goes
// for a screening with no card that is outside the record's ages.
describe('the iPhone\'s screening reminders against the record plan\'s own cards (US-77 AC18)', () => {
  const RECORDS: Array<[string, RoadmapFile]> = [
    ...Object.entries(recordGoldenRecords()).map(([n, raw]): [string, RoadmapFile] => [n, migrateFile(raw, { deviceId: 'g', now: at.toISOString() })]),
    ...recordGrid(),
    ...[[1986, 'male'], [1971, 'female'], [1954, 'male'], [1958, 'female'], [1966, 'female']].flatMap(([year, sex]) => [
      { colorectalMethod: 'fit_annual', colorectalLastDate: '2024-01', colorectalResult: 'abnormal', colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2024-03' },
      { colorectalMethod: 'colonoscopy_10yr', colorectalLastDate: '2019-03' },
      { dexaScreening: 'dexa_scan', dexaLastDate: '2021-05', dexaResult: 'normal' },
      { dexaScreening: 'dexa_scan', dexaLastDate: '2024-01', dexaResult: 'osteoporosis', dexaFollowupStatus: 'completed', dexaFollowupDate: '2024-03' },
      { breastFrequency: 'annual', breastLastDate: '2025-02', cervicalMethod: 'pap_every_3yr', cervicalLastDate: '2023-02', prostateDiscussion: 'will_screen' },
    ].map((s): [string, RoadmapFile] => {
      const f = person(sex as 'male' | 'female', year as number, s, { value: 1.2, day: '2025-06-10' });
      return [`${sex} ${year} ${JSON.stringify(s)}`, { ...f, profile: { ...f.profile, heightCm: 170 } }];
    })),
    // A birth month or year outside the plan's bounds, which the plan drops (birthInBounds), at the authorities'
    // boundary ages: the age the gate reads is the plan's, not the raw profile's.
    ...([[1981, 13], [1982, 13], [1976, 0], [1977, 13], [1961, 13], [1956, 13], [1951, 13], [1850, 6], [2030, 6]] as const)
      .flatMap(([year, month]) => (['male', 'female'] as const).map((sex): [string, RoadmapFile] => {
        const f = person(sex, year, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01', dexaScreening: 'dexa_scan', dexaLastDate: '2021-05', dexaResult: 'normal', breastFrequency: 'annual', breastLastDate: '2025-02', prostateDiscussion: 'will_screen' }, { value: 1.2, day: '2025-06-10' });
        return [`${sex} born ${month}/${year}, outside the bounds`, { ...f, profile: { ...f.profile, birthMonth: month, heightCm: 170 } }];
      })),
  ];
  it.each(RECORDS)('%s', (_name, file) => {
    const cards = (computeRecordPlan(file, at)?.suggestions ?? []).map((x) => x.id).filter((id) => id.startsWith('screening-'));
    const phone = new Set(door(file).upcoming.map((i) => i.category));
    // The gate's own age path (reminders.ts recordSchedule): the plan's birth info, out-of-bounds parts dropped.
    const age = screeningAge(birthInBounds(file.profile), at);
    const answers = screeningsToInputs(fileScreeningRows(file.screenings), at);
    const followups = followupKinds(file, at);
    for (const item of web(file).filter((i) => i.category.startsWith('screening_'))) {
      // US-77 AC17: a follow-up or a raised PSA's repeat is never on the iPhone.
      if (followups[item.category]) { expect(phone.has(item.category), `${item.category}: a follow-up`).toBe(false); continue; }
      const id = item.category.slice('screening_'.length);
      const carded = cards.some((c) => c === `screening-${id}` || c.startsWith(`screening-${id}-`));
      const row = RECORD_SCREENING_ROWS.find((r) => r.id === id);
      const inAges = !!row && age !== undefined && recordScreeningApplies(row, age, file.profile.sex ?? undefined, answers);
      if (carded) expect(phone.has(item.category), `${item.category}: a card shows it`).toBe(true);
      if (!carded && !inAges) expect(phone.has(item.category), `${item.category}: no card, outside the ages`).toBe(false);
    }
  });
});
