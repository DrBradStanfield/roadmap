// US-25 AC45: height and sex answers print one way on both clients, from these two functions.
import { describe, expect, it } from 'vitest';
import { sexLabel } from './input-form';
import { formatHeightDisplay } from './units-display';

describe('profile answer words (US-25 AC45)', () => {
  it('prints a sex answer capitalised', () => {
    expect([sexLabel('male'), sexLabel('female')]).toEqual(['Male', 'Female']);
  });

  it('prints a height as feet and inches in US units, centimetres otherwise', () => {
    expect(formatHeightDisplay(177.8, 'conventional')).toBe('5\'10"');
    expect(formatHeightDisplay(152.4, 'conventional')).toBe('5\'0"');
    expect(formatHeightDisplay(177.8, 'si')).toBe('178 cm');
  });
});
