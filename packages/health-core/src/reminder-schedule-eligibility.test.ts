// US-06: screening nudges follow health_roadmap_algorithm.md. This pins the
// emailed reminder schedule (US-17, US-23 AC1) to that doc's "Eligibility by Age &
// Sex" table at every age, sex and pack-year boundary. The schedule is the
// only reminder someone gets if they never reopen the app, so an off-by-one
// here silently drops or adds an email.
import { describe, it, expect } from 'vitest';
import { computeNextDueDates } from './reminder-schedule';
import type { ScreeningInputs } from './types';
import type { ReminderCategory } from './reminders';

// Every screening started, with a last date, so eligibility alone decides.
const ALL_STARTED: ScreeningInputs = {
  colorectalMethod: 'fit_annual',
  colorectalLastDate: '2025-01',
  breastFrequency: 'annual',
  breastLastDate: '2025-01',
  cervicalMethod: 'hpv_every_5yr',
  cervicalLastDate: '2025-01',
  lungSmokingHistory: 'former_smoker',
  lungPackYears: 20,
  lungScreening: 'annual_ldct',
  lungLastDate: '2025-01',
  prostateDiscussion: 'will_screen',
  prostateLastDate: '2025-01',
  dexaScreening: 'dexa_scan',
  dexaLastDate: '2025-01',
  dexaResult: 'normal',
};

function scheduled(sex: 'male' | 'female', age: number, screenings: ScreeningInputs = ALL_STARTED): Set<ReminderCategory> {
  return new Set(computeNextDueDates({ sex, age }, screenings, {}, []).map((i) => i.category));
}

describe('screening reminder eligibility (US-06, algorithm doc table)', () => {
  it.each([
    ['screening_colorectal', 'male', 34, false],
    ['screening_colorectal', 'male', 35, true],
    ['screening_colorectal', 'male', 75, true],
    ['screening_colorectal', 'male', 76, false],
    ['screening_colorectal', 'female', 35, true],
    ['screening_breast', 'female', 39, false],
    ['screening_breast', 'female', 40, true],
    ['screening_breast', 'male', 60, false],
    ['screening_cervical', 'female', 24, false],
    ['screening_cervical', 'female', 25, true],
    ['screening_cervical', 'female', 65, true],
    ['screening_cervical', 'female', 66, false],
    ['screening_cervical', 'male', 40, false],
    ['screening_lung', 'male', 49, false],
    ['screening_lung', 'male', 50, true],
    ['screening_lung', 'male', 80, true],
    ['screening_lung', 'male', 81, false],
    ['screening_lung', 'female', 50, true],
    ['screening_prostate', 'male', 44, false],
    ['screening_prostate', 'male', 45, true],
    ['screening_prostate', 'male', 79, true],
    ['screening_prostate', 'male', 80, false],
    ['screening_prostate', 'female', 60, false],
    ['screening_dexa', 'female', 49, false],
    ['screening_dexa', 'female', 50, true],
    ['screening_dexa', 'male', 59, false], // men from 60: US-07 AC22
    ['screening_dexa', 'male', 60, true],
  ] as const)('%s, %s aged %i: scheduled is %s', (category, sex, age, expected) => {
    expect(scheduled(sex, age).has(category)).toBe(expected);
  });

  it('lung needs a smoking history and at least 20 pack-years (US-07 AC1d, ACS 2023)', () => {
    expect(scheduled('male', 60, { ...ALL_STARTED, lungPackYears: 19 }).has('screening_lung')).toBe(false);
    expect(scheduled('male', 60, { ...ALL_STARTED, lungPackYears: undefined }).has('screening_lung')).toBe(false);
    expect(scheduled('male', 60, { ...ALL_STARTED, lungSmokingHistory: 'never_smoked' }).has('screening_lung')).toBe(false);
    expect(scheduled('male', 60, { ...ALL_STARTED, lungSmokingHistory: 'current_smoker' }).has('screening_lung')).toBe(true);
  });

  it('US-07 AC1g: past 80 an abnormal lung CT keeps its reminder; a normal one does not (Brad 2026-11-03)', () => {
    const abnormal: ScreeningInputs = { ...ALL_STARTED, lungPackYears: 25, lungResult: 'abnormal', lungFollowupStatus: 'not_organized' };
    expect(scheduled('male', 81, abnormal).has('screening_lung')).toBe(true);
    expect(scheduled('male', 81, { ...abnormal, lungResult: 'normal', lungFollowupStatus: undefined }).has('screening_lung')).toBe(false);
    expect(scheduled('male', 49, abnormal).has('screening_lung')).toBe(false);
  });

  it('US-07 AC1f: an abnormal lung CT keeps its reminder whatever the pack-years (Brad 2026-11-03)', () => {
    const abnormal: ScreeningInputs = { ...ALL_STARTED, lungPackYears: 15, lungResult: 'abnormal', lungFollowupStatus: 'not_organized' };
    expect(scheduled('male', 60, abnormal).has('screening_lung')).toBe(true);
    expect(scheduled('male', 60, { ...abnormal, lungFollowupStatus: 'scheduled', lungFollowupDate: '2026-12' }).has('screening_lung')).toBe(true);
    // A normal result below 20 pack-years still gets no reminder; past 80 an abnormal one keeps it (AC1g).
    expect(scheduled('male', 60, { ...abnormal, lungResult: 'normal' }).has('screening_lung')).toBe(false);
    expect(scheduled('male', 81, abnormal).has('screening_lung')).toBe(true);
    expect(scheduled('male', 49, abnormal).has('screening_lung')).toBe(false);
    // The card needs a last LDCT date, so with no last date, no reminder either.
    expect(scheduled('male', 60, { ...abnormal, lungLastDate: undefined }).has('screening_lung')).toBe(false);
    // Change 7 (Brad 2026-11-12): outside routine eligibility a completed follow-up keeps its repeat reminder, dated or not.
    const done: ScreeningInputs = { ...abnormal, lungFollowupStatus: 'completed', lungFollowupDate: '2025-04' };
    expect(scheduled('male', 60, done).has('screening_lung')).toBe(true);
    expect(scheduled('male', 60, { ...done, lungFollowupDate: undefined }).has('screening_lung')).toBe(true);
    expect(scheduled('male', 82, { ...done, lungPackYears: 25 }).has('screening_lung')).toBe(true);
    // At 50-80 with 20+ pack-years nothing changes: the post-follow-up reminder runs.
    expect(scheduled('male', 60, { ...done, lungPackYears: 25 }).has('screening_lung')).toBe(true);
  });

  it('a screening not yet started schedules nothing', () => {
    const notStarted: ScreeningInputs = {
      ...ALL_STARTED,
      colorectalMethod: 'not_yet_started',
      breastFrequency: 'not_yet_started',
      cervicalMethod: 'not_yet_started',
      lungScreening: 'not_yet_started',
      dexaScreening: 'not_yet_started',
    };
    const items = scheduled('female', 60, notStarted);
    for (const category of ['screening_colorectal', 'screening_breast', 'screening_cervical', 'screening_lung', 'screening_dexa'] as const) {
      expect(items.has(category)).toBe(false);
    }
  });

  it('prostate needs an elected screen and a last date', () => {
    expect(scheduled('male', 60, { ...ALL_STARTED, prostateDiscussion: 'not_yet' }).has('screening_prostate')).toBe(false);
    expect(scheduled('male', 60, { ...ALL_STARTED, prostateLastDate: undefined }).has('screening_prostate')).toBe(false);
  });

  it('a DEXA awaiting its result schedules nothing', () => {
    expect(scheduled('female', 60, { ...ALL_STARTED, dexaResult: 'awaiting' }).has('screening_dexa')).toBe(false);
  });
});
