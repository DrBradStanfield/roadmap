import { psaBand } from './psa-band';
// US-06 AC28 (Brad 2026-12-04, the kept 45-49 card of screening Change 5): for men aged 45 to 49 the
// "Discuss prostate cancer screening" card names the men the American Cancer Society advises to start at 45.
// From 50 the card is unchanged, and nothing else about the prostate rules moves.
// The 45-49 words are Brad's approved sentence, byte for byte. A mismatch goes back to Brad; never reword here.
import { describe, expect, it } from 'vitest';
import { generateSuggestions } from './suggestions';
import { SCREENING_REFS } from './screening-rules';
import type { HealthResults, ScreeningInputs } from './types';

const UNDER_50 = 'Prostate screening usually starts at 50. The American Cancer Society recommends starting at 45 for Black men and for men whose father, brother or son has had prostate cancer. Discuss with your doctor.';
const FROM_50 = 'PSA testing is an option after an informed discussion with your doctor. Benefits and risks vary by individual.';

function prostateCards(age: number, sex: string | undefined, scr: ScreeningInputs = {}) {
  const results: HealthResults = { heightCm: 175, idealBodyWeight: 73.8, proteinTarget: 89, age, suggestions: [] };
  return generateSuggestions({ heightCm: 175, sex: sex as 'male' | 'female' | undefined }, results, 'si', undefined, scr)
    .filter((s) => s.id.startsWith('screening-prostate'))
    .map(({ id, priority, title, description }) => ({ id, priority, title, description }));
}

describe('US-06 AC28: the prostate start card at 45 to 49', () => {
  it('men aged 45 and 49 see the approved sentence, title and priority unchanged', () => {
    for (const age of [45, 47, 49]) {
      expect(prostateCards(age, 'male')).toEqual([
        { id: 'screening-prostate', priority: 'info', title: 'Discuss prostate cancer screening', description: UNDER_50 },
      ]);
    }
  });

  it('a man of 44 sees no prostate card', () => {
    expect(prostateCards(44, 'male')).toEqual([]);
  });

  it('from 50 the card keeps its text', () => {
    for (const age of [50, 70]) {
      expect(prostateCards(age, 'male')).toEqual([
        { id: 'screening-prostate', priority: 'info', title: 'Discuss prostate cancer screening', description: FROM_50 },
      ]);
    }
  });

  it('a raised PSA at 47 still shows "Elevated PSA" alone', () => {
    expect(prostateCards(47, 'male', { prostatePsaValue: 4.0, prostatePsaBand: psaBand({ value: 4.0 }, 47) }).map((c) => c.id)).toEqual(['screening-prostate-elevated']);
  });

  it('women and unknown sex get no prostate card at 45 to 49', () => {
    for (const age of [45, 49]) {
      expect(prostateCards(age, 'female')).toEqual([]);
      expect(prostateCards(age, undefined)).toEqual([]);
    }
  });

  it('the form note is unchanged: it opens "Screening", where the card opens "Prostate screening"', () => {
    expect(SCREENING_REFS.prostateByAge(47)).toBe(UNDER_50.replace('Prostate screening', 'Screening'));
    expect(SCREENING_REFS.prostateByAge(50)).toBe('PSA testing is an option after an informed discussion with your doctor.');
  });
});
