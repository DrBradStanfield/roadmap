import { describe, expect, it } from 'vitest';
import { acceptsTyped, refusesTypedChange } from './typed-number';

// US-25 AC39 (lead M21): the keystroke rule for number boxes, written once for web and
// iPhone (TypedNumber.swift `accepts` replays typed-number-cases.json). Digits, one decimal
// mark of either kind, no more digits than the field holds, and a dose no more than its limit.
describe('US-25 AC39: what a number box takes as it is typed', () => {
  it.each([
    // text, pressure, value, dose
    ['', true, true, true],
    ['120', true, true, true],
    ['1200', false, true, true],
    ['12.', false, true, true],
    ['.5', false, true, true],
    [',', false, true, true],
    ['12345', false, true, true],
    ['123456', false, false, false],
    ['5.123', false, true, false],
    ['5,1234', false, false, false],
    ['99999', false, true, true],
    ['99999.99', false, true, false],
    ['99999.995', false, true, false],
    ['99999.9951', false, false, false],
    ['100000', false, false, false],
    ['1,234', false, true, false],
    ['1,234.5', false, false, false],
    ['1,234,567', false, false, false],
    ['-5', false, false, false],
    [' 5', false, false, false],
    ['5a', false, false, false],
    // An Arabic or Persian keypad's digits and decimal mark count as their ASCII twins.
    ['٥', true, true, true],
    ['۸۰', true, true, true],
    ['١٢٫٥', false, true, true],
    ['١٢٣٤٥٦', false, false, false],
    ['١٫٢٣٤', false, true, false],
    ['５', false, false, false],
    ['१', false, false, false],
  ])('%j: pressure %s, value %s, dose %s', (text, pressure, value, dose) => {
    expect(acceptsTyped(text, 'pressure')).toBe(pressure);
    expect(acceptsTyped(text, 'value')).toBe(value);
    expect(acceptsTyped(text, 'dose')).toBe(dose);
  });

  it('a change that breaks the rule is undone, unless the text before it broke it too', () => {
    expect(refusesTypedChange('value', '12345', '123456')).toBe(true);
    expect(refusesTypedChange('value', '1234', '12345')).toBe(false);
    // A loaded value past the widths is never held: the person can still edit it down.
    expect(refusesTypedChange('dose', '100000', '1000000')).toBe(false);
    expect(refusesTypedChange('dose', '100000', '10000')).toBe(false);
    expect(refusesTypedChange('pressure', '12', '12.')).toBe(true);
  });
});
