// US-06 AC25: one supplement dose rule for both forms.
import { describe, expect, it } from 'vitest';
import { SUPPLEMENT_DOSE_DECIMALS, SUPPLEMENT_DOSE_MAX, SUPPLEMENT_DOSE_REFUSED, isSupplementDoseAllowed, isTypedSupplementDoseAllowed } from './supplement-dose';
import { TYPED_NUMBER_FIELDS } from './typed-number';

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

describe('US-06 AC26: a typed dose takes two decimal places', () => {
  it('two, the width the iPhone box holds', () => {
    expect(SUPPLEMENT_DOSE_DECIMALS).toBe(2);
    expect(TYPED_NUMBER_FIELDS.dose.decimals).toBe(SUPPLEMENT_DOSE_DECIMALS);
  });

  it.each([
    ['nothing typed (no dose)', '', true],
    ['spaces only', '  ', true],
    ['a whole number', '25', true],
    ['one decimal', '2.5', true],
    ['two decimals', '2.55', true],
    ['two decimals, a comma mark', '2,55', true],
    ['a trailing mark', '5.', true],
    ['the maximum with two decimals of zero', '99999.00', true],
    ['three decimals', '2.555', false],
    ['three decimals, a comma mark', '0,125', false],
    ['three decimals of zero', '1.000', false],
    ['a small dose past two decimals', '0.001', false],
    ['just over the limit', '99999.01', false],
    ['zero', '0', false],
    ['a negative', '-5', false],
    ['not a number', 'abc', false],
    ['a leading mark', '.5', true],
    ['two decimals of zero, nothing whole', '0.00', false],
    ['an ambiguous comma', '1,000', false],
    ['a comma and a dot', '1,234.56', false],
    ['a dot and a comma', '1.234,56', false],
    ['an exponent', '1e3', false],
    ['three decimals, a trailing zero', '2.500', false],
  ])('%s: "%s" is %s', (_name, text, allowed) => {
    expect(isTypedSupplementDoseAllowed(text)).toBe(allowed);
  });

  it('a stored dose is not held to the decimals: the number rule still takes 0.001', () => {
    expect(isSupplementDoseAllowed(0.001)).toBe(true);
  });

  it('one sentence for every refused dose, the owner\'s words (Brad 2026-12-02)', () => {
    expect(SUPPLEMENT_DOSE_REFUSED).toBe('Enter a dose greater than 0 and no more than 99999, with up to two decimal places. This dose was not saved.');
  });
});
