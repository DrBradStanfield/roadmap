/** US-23 AC6c and AC6d on the iPhone's record build (US-77): the record plan's screening cards and the screening
 *  questions read one age, at the UTC month, whatever the phone's zone, and a stored out-of-range birth year or month
 *  reads as the plan reads it. The phone passes wall-clock time with no zone; the zone is set per test (own `forks`
 *  child). Colorectal, from 45 by the American Cancer Society's rule. Synthetic records only. */
process.env.TZ = 'UTC';

import { afterEach, describe, expect, it } from 'vitest';
import { planJson, screenJson } from './entry';
import { newRecord } from './my-data';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

afterEach(() => { process.env.TZ = 'UTC'; });

function record(now: string, birthYear: number, birthMonth?: number): string {
  const file = newRecord(now, 'phone', 'en-NZ', 'UTC');
  return JSON.stringify({
    ...file,
    profile: { ...file.profile, sex: 'male', heightCm: 178, birthYear, ...(birthMonth === undefined ? {} : { birthMonth }) },
  } satisfies RoadmapFile);
}

/** The record plan's age (its plain number, on the phone's own day) and colorectal cards, and whether the questions ask about colorectal screening. */
function colorectal(json: string, now: string) {
  const plan = JSON.parse(planJson(json, now, 'phone')) as { measures: { age?: number }; suggestions: Array<{ id: string }> };
  const { myData } = JSON.parse(screenJson(json, now, 'phone')) as { myData: { screenings: Array<{ groups: Array<{ id: string }> }> } };
  return {
    age: plan.measures.age ?? null,
    cards: plan.suggestions.filter((s) => s.id.startsWith('screening-colorectal')).map((s) => s.id),
    questions: myData.screenings.some((s) => s.groups.some((g) => g.id === 'colorectal')),
  };
}

describe('the record build\'s screening cards and questions read one age, at the UTC month (US-23 AC6c, US-77)', () => {
  it.each([
    ['New York at 20:00 on 30 Nov (1 Dec in UTC), born Dec 1981: 45 at the UTC month, the card shows', 'America/New_York', '2026-11-30T20:00:00.000', 12, true],
    ['Auckland at 01:00 on 1 Dec (30 Nov in UTC), born Dec 1981: 44 at the UTC month, no card', 'Pacific/Auckland', '2026-12-01T01:00:00.000', 12, false],
  ])('a phone in %s', (_name, tz, now, birthMonth, shown) => {
    process.env.TZ = tz;
    const read = colorectal(record(now, 1981, birthMonth), now);
    expect(read.cards.length > 0).toBe(shown);
  });
});

describe('the record build reads a stored out-of-range birth year or month as the plan does (US-23 AC6d, US-77)', () => {
  const NOW = '2026-11-30T15:00:00.000';
  it.each([
    ['birth year 1893: no age, so no card and no questions', 1893, undefined, { age: null, cards: [], questions: false }],
    ['birth month 13 with year 1976: January, 50: the card and the questions', 1976, 13, { age: 50, cards: ['screening-colorectal'], questions: true }],
    ['control: born November 1976: the card and the questions', 1976, 11, { age: 50, cards: ['screening-colorectal'], questions: true }],
  ])('%s', (_name, birthYear, birthMonth, expected) => {
    expect(colorectal(record(NOW, birthYear, birthMonth), NOW)).toEqual(expected);
  });
});
