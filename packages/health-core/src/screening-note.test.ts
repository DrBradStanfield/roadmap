// US-62 AC41: Cancer screening's note where no screening question applies, the iPhone's words.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { screeningForm } from './input-form';
import { screeningNote } from './screening-note';

const NO_AGE = 'Screening questions appear once your sex, birth year and height are in About you.';
const NO_SEX = 'Some screening questions depend on your sex. Add it in About you.';
const NONE_APPLY = 'No screening questions apply at your age and sex yet.';

describe('US-62 AC41: the screening note', () => {
  it.each([
    ['no age', undefined, 'female', NO_AGE],
    ['no sex', 30, undefined, NO_SEX],
    ['nothing applies at 20', 20, 'male', NONE_APPLY],
  ] as const)('%s: the note', (_, age, sex, note) => {
    const screenings = screeningForm(age, sex, {});
    expect(screenings).toEqual([]);
    expect(screeningNote(age, sex, screenings)).toBe(note);
  });

  it('no note while a screening question applies', () => {
    const screenings = screeningForm(55, 'female', {});
    expect(screenings.length).toBeGreaterThan(0);
    expect(screeningNote(55, 'female', screenings)).toBeNull();
  });

  // US-62 AC42 (lead W1-5b): both clients read this one copy; neither keeps its own words. Since US-30 AC11
  // the one caller is health-core's planForms, which both clients build their questions with.
  it('US-62 AC42: planForms reads screeningNote and holds no copy of the words', () => {
    const source = readFileSync(new URL('./plan-forms.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/import \{ screeningNote \} from '[^']*screening-note';/);
    expect(source).toMatch(/screeningNote\([\w.]+, [\w.]+, \w+\)/);
    for (const note of [NO_AGE, NO_SEX, NONE_APPLY]) expect(source).not.toContain(note);
  });
  it.each([
    ['the web', '../../../widget-src/src/components/HealthTool.tsx'],
    ['the iPhone engine', '../../../ios/engine/my-data-forms.ts'],
  ])('US-62 AC42: %s builds its questions with planForms and holds no copy of the words', (_, path) => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    expect(source).toMatch(/import \{[^}]*\bplanForms\b[^}]*\} from '[^']*plan-forms';/);
    expect(source).toMatch(/\bplanForms\(/);
    for (const note of [NO_AGE, NO_SEX, NONE_APPLY]) expect(source).not.toContain(note);
  });
  // US-30 AC11: the engine reads the basis computePlan's pipeline computed (planAndBasis), never its own.
  it('US-30 AC11: the iPhone engine computes no plan basis of its own', () => {
    const source = readFileSync(new URL('../../../ios/engine/my-data-forms.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/\bplanBasisOf\b/);
    expect(source).toMatch(/\bplanAndBasis\(/);
  });
});
