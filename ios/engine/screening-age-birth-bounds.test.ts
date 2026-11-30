/** US-23 AC6d on the iPhone: a stored birth year or month outside the plan's bounds gives planJson's cards,
 *  remindersJson and screenJson's questions one screening age. Synthetic records only. */
process.env.TZ = 'UTC';

import { describe, expect, it } from 'vitest';
import { planJson, remindersJson, screenJson } from './entry';
import { newRecord } from './my-data';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

const NOW = '2026-11-30T15:00:00.000';

function record(birthYear: number, birthMonth?: number): string {
  const file = newRecord(NOW, 'phone', 'en-NZ', 'UTC');
  return JSON.stringify({
    ...file,
    profile: { ...file.profile, sex: 'female', heightCm: 165, birthYear, ...(birthMonth === undefined ? {} : { birthMonth }) },
    screenings: { ...file.screenings, dexaScreening: 'dexa_scan', dexaLastDate: '2019-01', dexaResult: 'normal' },
  } satisfies RoadmapFile);
}

/** The engine's DEXA cards, whether the reminders list DEXA, and whether the questions show Bone Density. */
function dexa(json: string) {
  const plan = JSON.parse(planJson(json, NOW, 'phone')) as { results: { suggestions: Array<{ id: string }> } };
  const reminders = JSON.parse(remindersJson(json, NOW, 'phone')) as { upcoming: Array<{ category: string }> };
  const { myData } = JSON.parse(screenJson(json, NOW, 'phone')) as { myData: { screenings: Array<{ id: string }> } };
  return {
    card: plan.results.suggestions.some((s) => s.id.startsWith('screening-dexa')),
    reminder: reminders.upcoming.some((i) => i.category === 'screening_dexa'),
    questions: myData.screenings.some((s) => s.id === 'bone-density'),
  };
}

describe('the iPhone engine reads a stored out-of-range birth year or month as the plan does (US-23 AC6d)', () => {
  it.each([
    ['birth year 1893: no age, so no card, no reminder, no questions', 1893, undefined, { card: false, reminder: false, questions: false }],
    ['birth month 13 with year 1976: January, 50, so all three', 1976, 13, { card: true, reminder: true, questions: true }],
    ['control: born November 1976: all three', 1976, 11, { card: true, reminder: true, questions: true }],
  ])('%s', (_name, birthYear, birthMonth, expected) => {
    expect(dexa(record(birthYear, birthMonth))).toEqual(expected);
  });
});
