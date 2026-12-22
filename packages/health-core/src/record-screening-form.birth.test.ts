// US-23 AC6c and AC6d: the record's screening questions read the birth the plan keeps, so they agree with the plan's
// screening cards and the age the plan hands the form. A birth year outside 1900 to this year gives no age; a birth
// month outside 1 to 12 reads as January.
import { describe, expect, it } from 'vitest';
import { screeningForm } from './input-form';
import { rawDose } from './mappings';
import { planAndBasis } from './plan';
import { derivePlanInputs } from './plan-inputs';
import { computeRecordPlan } from './record-plan';
import { buildRecordScreen } from './record-screen';
import { recordScreeningForms } from './record-screening-form';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { SCREENING_RULES } from './screening-rules';

const person = (sex: 'female' | 'male', birth: { birthYear?: number; birthMonth?: number }): RoadmapFile => {
  const f = createEmptyFile({ deviceId: 'birth-range', now: '2026-01-01T00:00:00Z' });
  return { ...f, profile: { ...f.profile, sex, heightCm: 170, ...birth } };
};
const groups = (sections: { groups: { id: string }[] }[]) => sections.flatMap((s) => s.groups.map((g) => g.id));
const BIRTHS = [{ birthYear: 1893 }, { birthYear: 1899 }, { birthYear: 197 }, { birthYear: 1 }, { birthYear: 1900 },
  { birthYear: 1986, birthMonth: 13 }, { birthYear: 1976, birthMonth: 13 }, { birthYear: 1976, birthMonth: 0 },
  { birthYear: 1976, birthMonth: 11 }, { birthYear: 1976, birthMonth: 12 }, { birthYear: 1986, birthMonth: 12 }, {}, { birthYear: 2027 }, { birthYear: 2030 }];
// The 2060 rows tell a missing `now` apart only while the real clock is before 2027 (the 2027 birth) and 2030 (the 2030 birth).
const INSTANTS = ['2026-11-30T15:00:00Z', '2026-11-30T23:30:00Z', '2026-12-01T00:30:00Z', '2026-12-31T23:30:00Z', '2027-01-01T00:30:00Z',
  '2060-06-01T12:00:00Z']; // a clock past the real one: the year cap follows the instant, as the plan's does
const ROWS = INSTANTS.flatMap((at) => (['female', 'male'] as const).flatMap((sex) => BIRTHS.map((birth) => [at, sex, JSON.stringify(birth)] as const)));

describe('the record screen\'s screening questions and the plan read one age (US-23 AC6d)', () => {
  it.each(ROWS)('at %s a %s born %s', (at, sex, birth) => {
    const file = person(sex, JSON.parse(birth));
    const now = new Date(at);
    const derived = derivePlanInputs(file, rawDose, now);
    const forPlanAge = groups(screeningForm(planAndBasis(file, now).basis.screeningAge, sex, derived.screenings));
    const questions = groups(recordScreeningForms(file, now).screenings);
    const screen = buildRecordScreen(file, at, {}, { documentShelf: () => [], idOf: (s) => s.kind });
    expect(questions).toEqual(forPlanAge);
    expect(groups(screen.myData.screenings)).toEqual(forPlanAge);
    // Each screening card has its questions.
    const cards = (computeRecordPlan(file, now)?.suggestions ?? []).map((c) => c.id);
    for (const rule of SCREENING_RULES) {
      if (cards.some((c) => c === `screening-${rule.id}` || c.startsWith(`screening-${rule.id}-`))) expect(questions).toContain(rule.id);
    }
  });

  it('born 1893: no screening cards and no screening questions; born 1986 in month 13: the breast card and its questions', () => {
    const now = new Date('2026-11-30T15:00:00Z');
    const old = person('female', { birthYear: 1893 });
    expect(computeRecordPlan(old, now)?.suggestions.filter((c) => c.id.startsWith('screening-'))).toEqual([]);
    expect(recordScreeningForms(old, now).screenings).toEqual([]);
    const forty = person('female', { birthYear: 1986, birthMonth: 13 });
    expect(computeRecordPlan(forty, now)?.suggestions.map((c) => c.id)).toContain('screening-breast');
    expect(groups(recordScreeningForms(forty, now).screenings)).toContain('breast');
  });
});
