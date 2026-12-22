/**
 * US-74 AC2a: a weight or waist the person entered is judged in the units it
 * was typed in, through any number of unit switches, as the vitals grid judges
 * a typed cell (US-05 AC2a). The other units' range is rounded inward
 * (getDisplayRange: weight 45 to 661 lbs, waist 16 to 78.7 in), so a value in
 * range where it was typed must not turn into an error, and drop out of the
 * results and the save, only because the boxes now show the other units.
 */
import { describe, expect, it } from 'vitest';
import { rangeMessage } from '@roadmap/health-core/cell-unit';
import type { UnitSystem } from '@roadmap/health-core/units';
import { boxesFor, readBoxes, switchBoxes, typed, type Boxes, type Field } from './boxes';

const other = (system: UnitSystem): UnitSystem => (system === 'si' ? 'conventional' : 'si');
const typeInto = (boxes: Boxes, field: Field, text: string, system: UnitSystem): Boxes => ({ ...boxes, [field]: typed(boxes[field], 'text', text, system) });
const key = { weight: 'weightKg', waist: 'waistCm' } as const;

describe('US-74 AC2a: an entered weight or waist is judged in the units it was typed in', () => {
  it.each([
    ['weight', '20', 'si'], ['weight', '20.4', 'si'], ['weight', '300', 'si'], ['weight', '299.9', 'si'],
    ['waist', '40', 'si'], ['waist', '40.6', 'si'], ['waist', '199.9', 'si'], ['waist', '200', 'si'],
    ['weight', '45', 'conventional'], ['waist', '78.7', 'conventional'],
  ] as Array<['weight' | 'waist', string, UnitSystem]>)('%s %s typed in %s stays a value, with no error, through three switches', (field, text, system) => {
    let boxes = typeInto(boxesFor({ heightCm: 170 }, system), field, text, system);
    const value = readBoxes(boxes, system).values[key[field]];
    expect(value).toBeDefined();
    let shownIn = system;
    for (let i = 0; i < 3; i++) {
      boxes = switchBoxes(boxes, shownIn, other(shownIn));
      shownIn = other(shownIn);
      const read = readBoxes(boxes, shownIn);
      expect(read.errors[key[field]]).toBeUndefined();
      expect(read.values[key[field]]).toBe(value);
      expect(read.entered.has(field)).toBe(true);
    }
  });

  it('44.5 lbs, refused where it was typed, stays refused once shown as 20.2 kg, in its own words, and when "20.2" is typed back', () => {
    const us = typeInto(boxesFor({ heightCm: 170 }, 'conventional'), 'weight', '44.5', 'conventional');
    expect(readBoxes(us, 'conventional').errors.weightKg).toBe(rangeMessage('weight', 'conventional', 'below'));
    const si = switchBoxes(us, 'conventional', 'si');
    expect(si.weight.text).toBe('20.2');
    const read = readBoxes(si, 'si');
    expect(read.errors.weightKg).toBe(rangeMessage('weight', 'conventional', 'below'));
    expect(read.values.weightKg).toBeUndefined();
    const retyped = readBoxes(typeInto(si, 'weight', '20.2', 'si'), 'si');
    expect([retyped.errors.weightKg, retyped.values.weightKg, retyped.entered.has('weight')]).toEqual([rangeMessage('weight', 'conventional', 'below'), undefined, false]);
  });

  it.each([
    ['weight', '19', 'si', 'below', 'Min 20 kg'], ['weight', '310', 'si', 'above', 'Max 300 kg'], ['waist', '35', 'si', 'below', 'Min 40 cm'],
    ['weight', '30', 'conventional', 'below', 'Min 45 lbs'], ['weight', '700', 'conventional', 'above', 'Max 661 lbs'], ['waist', '90', 'conventional', 'above', 'Max 78.7 in'],
  ] as Array<['weight' | 'waist', string, UnitSystem, 'below' | 'above', string]>)('%s %s typed in %s, out of range in either units (%s), says "%s" through three switches', (field, text, system, fault, words) => {
    expect(rangeMessage(field, system, fault)).toBe(words);
    let boxes = typeInto(boxesFor({ heightCm: 170 }, system), field, text, system);
    let shownIn = system;
    for (let i = 0; i < 4; i++) {
      const read = readBoxes(boxes, shownIn);
      expect([read.errors[key[field]], read.values[key[field]]]).toEqual([words, undefined]);
      boxes = switchBoxes(boxes, shownIn, other(shownIn));
      shownIn = other(shownIn);
    }
  });

  it('a new number typed after the switch is judged in the units shown: 44.2 lbs over a 20 kg entry is refused', () => {
    const us = switchBoxes(typeInto(boxesFor({ heightCm: 170 }, 'si'), 'weight', '20', 'si'), 'si', 'conventional');
    const retyped = typeInto(us, 'weight', '44.2', 'conventional');
    expect(readBoxes(retyped, 'conventional').errors.weightKg).toBe(rangeMessage('weight', 'conventional', 'below'));
    expect(readBoxes(retyped, 'conventional').values.weightKg).toBeUndefined();
    expect(readBoxes(switchBoxes(retyped, 'conventional', 'si'), 'si').errors.weightKg).toBe(rangeMessage('weight', 'conventional', 'below'));
  });

  it('control: a value only filled from the record is never range-checked, before or after a switch', () => {
    const boxes = boxesFor({ heightCm: 170, weightKg: 20, waistCm: 200 }, 'si');
    const us = readBoxes(switchBoxes(boxes, 'si', 'conventional'), 'conventional');
    expect(us.errors).toEqual({});
    expect([us.values.weightKg, us.values.waistCm, us.entered.size]).toEqual([20, 200, 0]);
  });
});
