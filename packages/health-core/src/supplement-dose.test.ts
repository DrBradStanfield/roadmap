// US-06 AC25: one supplement dose rule for both forms.
import { describe, expect, it } from 'vitest';
import { SUPPLEMENT_DOSE_MAX, isSupplementDoseAllowed } from './supplement-dose';

describe('US-06 AC25: the supplement dose limit', () => {
  it('is 99999 inclusive', () => {
    expect(SUPPLEMENT_DOSE_MAX).toBe(99999);
  });

  it.each([
    ['the maximum', 99999, true],
    ['just over, by a hundredth', 99999.01, false],
    ['just over, by a whole', 100000, false],
    ['a decimal', 2.5, true],
    ['a small decimal', 0.001, true],
    ['zero', 0, false],
    ['a negative', -5, false],
    ['empty (no dose)', null, true],
    ['not a number', Number.NaN, false],
    ['infinity', Number.POSITIVE_INFINITY, false],
  ])('%s: %s is %s', (_name, dose, allowed) => {
    expect(isSupplementDoseAllowed(dose)).toBe(allowed);
  });
});
