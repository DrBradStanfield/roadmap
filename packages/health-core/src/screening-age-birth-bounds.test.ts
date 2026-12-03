/** US-23 AC6d: a record that already holds a birth year or month outside the plan's bounds (1900 to this year; 1 to 12)
 *  gets one screening age on every reader: the plan's cards, get_plan's `due`, the reminder schedule, the questions and
 *  the upload gate. The questions and the upload gate read the plan's kept inputs, as the web (planBasis.screeningAge)
 *  and the iPhone (my-data-forms.ts) pass them. Synthetic records only. */
process.env.TZ = 'UTC';

import { describe, expect, it } from 'vitest';
import { computePlan } from './plan';
import { computeReminderSchedule, followupKinds } from './reminder-schedule';
import { screeningForm } from './input-form';
import { screeningAge } from './screening-rules';
import { screeningTypeShown } from './upload-screening';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';
import { latestDayOnEarth } from './merge';

const NOW = new Date('2026-11-30T15:00:00Z');
const NEXT_YEAR = Number(latestDayOnEarth(new Date()).slice(0, 4)) + 1; // past the schema's last year (validation.ts latestYear) whatever the real clock says
/** A woman with a normal mammogram and DEXA scan in 2019, both overdue now. */
function record(birth: { birthYear?: number; birthMonth?: number }): RoadmapFile {
  const f = createEmptyFile({ deviceId: 'birth_bounds', now: '2026-01-01T00:00:00Z' });
  return {
    ...f,
    profile: { ...f.profile, sex: 'female', heightCm: 165, ...birth },
    screenings: { ...f.screenings, breastFrequency: 'annual', breastLastDate: '2019-01', breastResult: 'normal',
      dexaScreening: 'dexa_scan', dexaLastDate: '2019-01', dexaResult: 'normal', updatedAt: '2026-01-01T00:00:00Z' } as RoadmapFile['screenings'],
  };
}
/** What each reader does for breast and DEXA at NOW. */
function readers(file: RoadmapFile) {
  const plan = computePlan(file, NOW);
  const age = screeningAge(plan.inputs, NOW);
  const of = (ids: string[], prefix: string) => ['breast', 'dexa'].filter((id) => ids.some((x) => x.startsWith(`${prefix}${id}`)));
  return {
    cards: of(plan.results.suggestions.map((s) => s.id), 'screening-'),
    due: of(plan.due.map((i) => i.category), 'screening_'),
    reminders: of(computeReminderSchedule(file, NOW).map((i) => i.category), 'screening_'),
    boneQuestions: screeningForm(age, 'female', plan.screenings).some((s) => s.id === 'bone-density'),
    dexaUpload: screeningTypeShown({ screeningType: 'dexa' }, { age, sex: 'female' }) === 'dexa',
  };
}
// Unknown age: no card, no reminder, no questions; the upload gate lets an unknown age through (permissive by design).
const unknown = { cards: [], due: [], reminders: [], boneQuestions: false, dexaUpload: true };
const both = { cards: ['breast', 'dexa'], due: ['breast', 'dexa'], reminders: ['breast', 'dexa'], boneQuestions: true, dexaUpload: true };

describe('a stored birth year or month outside the plan\'s bounds is no age on any screening reader (US-23 AC6d)', () => {
  it.each([
    ['birth year 1893, no month', { birthYear: 1893 }, unknown],
    ['birth year 1899 (one below the bound), month 6', { birthYear: 1899, birthMonth: 6 }, unknown],
    ['birth year 197 (a half-typed year an older form saved)', { birthYear: 197 }, unknown],
    ['birth year 1, month 0 (the smallest case a card/reminder property found)', { birthYear: 1, birthMonth: 0 }, unknown],
    ['birth month 13 with year 1976: the plan reads January, 50', { birthYear: 1976, birthMonth: 13 }, both],
    ['control: birth year 1900 (the bound itself)', { birthYear: 1900 }, both],
    ['control: birth month 0 with year 1976 reads January on both sides', { birthYear: 1976, birthMonth: 0 }, both],
    ['control: born November 1976, 50 this month', { birthYear: 1976, birthMonth: 11 }, both],
    ['control: born December 1976, 49 until December: breast only', { birthYear: 1976, birthMonth: 12 },
      { cards: ['breast'], due: ['breast'], reminders: ['breast'], boneQuestions: false, dexaUpload: false }],
    ['control: no birth year', {}, unknown],
    ['control: a birth year next year', { birthYear: NEXT_YEAR }, unknown],
  ] as const)('%s', (_name, birth, expected) => {
    expect(readers(record(birth))).toEqual(expected);
  });

  // Only the screening items read the age: a blood test's reminder stays, as on main (US-07 AC6: the schedule keeps its items).
  it.each([
    ['birth year 1893 with an HbA1c from January: the HbA1c reminder stays, the screening reminders go', 1893, ['blood_test_hba1c']],
    ['control: born 1976 with the same HbA1c: the screening reminders and the HbA1c reminder', 1976, ['blood_test_hba1c', 'screening_breast', 'screening_dexa']],
  ] as const)('%s', (_name, birthYear, expected) => {
    const f = record({ birthYear });
    const withHba1c = { ...f, measurements: [createMeasurement({ id: 'm1', metricType: 'hba1c', value: 40, recordedAt: '2026-01-10T08:00:00Z', createdAt: '2026-01-10T08:00:00Z' })] };
    expect(computeReminderSchedule(withHba1c, NOW).map((i) => i.category).sort()).toEqual(expected);
  });

  // The PSA repeat's name (followupKinds, the iPhone's notification name) reads the same age as the schedule.
  it.each([
    ['a man with a stored birth year of 1893 and a raised PSA: no prostate card, no reminder, no repeat name', 1893, { cards: [], reminder: false, kind: undefined }],
    ['control: the same man born 1966: the prostate cards, the reminder and the repeat name', 1966,
      { cards: ['screening-prostate-overdue', 'screening-prostate-elevated'], reminder: true, kind: 'repeat' }],
  ] as const)('%s', (_name, birthYear, expected) => {
    const f = createEmptyFile({ deviceId: 'birth_bounds', now: '2026-01-01T00:00:00Z' });
    const file: RoadmapFile = { ...f, profile: { ...f.profile, sex: 'male', heightCm: 175, birthYear, birthMonth: 1 },
      screenings: { ...f.screenings, prostateDiscussion: 'will_screen' } as RoadmapFile['screenings'],
      measurements: [createMeasurement({ id: 'p0', metricType: 'psa', value: 4.5, recordedAt: '2026-04-10T00:00:00.000Z', createdAt: '2026-04-10T00:00:00.000Z' })] };
    expect({
      cards: computePlan(file, NOW).results.suggestions.map((s) => s.id).filter((id) => id.startsWith('screening-prostate')),
      reminder: computeReminderSchedule(file, NOW).some((i) => i.category === 'screening_prostate'),
      kind: followupKinds(file, NOW).screening_prostate?.kind,
    }).toEqual(expected);
  });
});
