import { describe, it, expect } from 'vitest';
import { healthyWaistBelow } from './row-target';
import { isWaistToHeightElevated, toCanonicalValue, waistToHeightRatio, type UnitSystem } from './units';

// US-06 AC5: the calculator's waist label follows the plan's own rule. The plan
// rounds the ratio to 2 decimals, so at 178 cm it turns elevated at 88.11 cm.
// The label prints the first waist, at the display step, that the plan grades
// elevated: 88 cm (0.494) is healthy and 89 cm (0.500) is not, so "<89 cm".
describe('healthyWaistBelow (US-06 AC5)', () => {
  it('at 178 cm reads 89 cm and 34.7 in', () => {
    expect(healthyWaistBelow(178, 'si')).toBe('89');
    expect(healthyWaistBelow(178, 'conventional')).toBe('34.7');
  });

  it('the label is graded elevated and one display step below it is healthy, at any height, in either unit', () => {
    const elevated = (cm: number, h: number) => isWaistToHeightElevated(waistToHeightRatio(cm, h));
    for (let h = 120; h <= 230; h += 0.5) {
      for (const unit of ['si', 'conventional'] as UnitSystem[]) {
        const label = Number(healthyWaistBelow(h, unit));
        const step = unit === 'si' ? 1 : 0.1;
        expect(elevated(toCanonicalValue('waist', label, unit), h), `${h} cm, ${unit}`).toBe(true);
        expect(elevated(toCanonicalValue('waist', label - step, unit), h), `${h} cm, ${unit}`).toBe(false);
      }
    }
  });
});
