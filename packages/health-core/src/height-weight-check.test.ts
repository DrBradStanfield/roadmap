// US-02 AC28: ask to check a height and a weight that do not fit each other. Synthetic values.
import { expect, it } from 'vitest';
import { feetInchesToCm } from './units-display';
import { toCanonicalValue } from './units';
import { CHECK_HEIGHT_WEIGHT, heightWeightCheck } from './height-weight-check';

it.each([
  ['a BMI of 10.0 at 200 cm', 200, 40, false],
  ['just below 10', 200, 39.7, true],
  ['9.96, which the plan shows as 10', 200, 39.84, false],
  ['a BMI of 80.0 at 150 cm', 150, 180, false],
  ['just above 80', 150, 180.2, true],
  ['80.04, which the plan shows as 80', 150, 180.09, false],
  ['inches typed in the cm box', 69, 80, true],
  ['a small adult', 105, 25, false],
  ['a child of ten', 138, 32, false],
  ['a large adult', 170, 220, false],
])('US-02 AC28: %s', (_, heightCm, weightKg, asks) => {
  expect(heightWeightCheck(heightCm, weightKg)).toBe(asks ? CHECK_HEIGHT_WEIGHT : null);
});

it('US-02 AC28: reads stored units, so US entries follow the same line', () => {
  expect(heightWeightCheck(feetInchesToCm(5, 10), toCanonicalValue('weight', 176, 'conventional'))).toBeNull();
  expect(heightWeightCheck(feetInchesToCm(5, 10), toCanonicalValue('weight', 60, 'conventional'))).toBe(CHECK_HEIGHT_WEIGHT);
});

it.each([[undefined, 80], [178, undefined], [30, 80], [178, 5], [300, 80], [178, 900], [NaN, 80]])('US-02 AC28: %s cm and %s kg ask nothing', (heightCm, weightKg) => {
  expect(heightWeightCheck(heightCm, weightKg)).toBeNull();
});

it('US-02 AC28: the words name no BMI, number or result', () => {
  expect(CHECK_HEIGHT_WEIGHT).toBe('Please check your height and weight. One of them may have a typing mistake or the wrong unit.');
});
