// US-02 AC14 (untangle lead A2-4): the input schema's height, weight and waist
// limits are UNIT_DEFS' SI ranges, and their refusal messages are the words
// they always were.
import { describe, expect, it } from 'vitest';
import { fieldBounds, healthInputSchema } from './validation';
import { UNIT_DEFS } from './units';

const message = (field: 'heightCm' | 'weightKg' | 'waistCm', value: number) => {
  const r = healthInputSchema.shape[field].safeParse(value);
  return r.success ? null : r.error.issues[0].message;
};

describe('US-02 AC14: body measurement limits come from UNIT_DEFS', () => {
  it.each([
    ['heightCm', 'height'],
    ['weightKg', 'weight'],
    ['waistCm', 'waist'],
  ] as const)('%s takes exactly UNIT_DEFS.%s SI range', (field, metric) => {
    const { min, max } = UNIT_DEFS[metric].validationRange.si;
    expect(fieldBounds(field)).toEqual({ min, max });
    expect(message(field, min)).toBeNull();
    expect(message(field, max)).toBeNull();
    expect(message(field, min - 0.001)).not.toBeNull();
    expect(message(field, max + 0.001)).not.toBeNull();
  });

  it('refuses with the same words as before', () => {
    expect([message('heightCm', 49.9), message('heightCm', 250.1)])
      .toEqual(['Height must be at least 50 cm', 'Height must be at most 250 cm']);
    expect([message('weightKg', 19.9), message('weightKg', 300.1)])
      .toEqual(['Weight must be at least 20 kg', 'Weight must be at most 300 kg']);
    expect([message('waistCm', 39.9), message('waistCm', 200.1)])
      .toEqual(['Waist must be at least 40 cm', 'Waist must be at most 200 cm']);
  });
});
