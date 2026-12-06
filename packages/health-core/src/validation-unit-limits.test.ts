// US-02 AC14 (untangle lead A2-4): the input schema's height, weight and waist
// limits are UNIT_DEFS' SI ranges, and their refusal messages are the words
// they always were.
import { describe, expect, it } from 'vitest';
import { fieldBounds, healthInputSchema, identityFieldRange, profileUpdateSchema } from './validation';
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

// Untangle A2-4: every lab and blood pressure limit comes from UNIT_DEFS too. The table is the
// bounds and words the schema held as literals on 2026-12-04; any drift in either fails here.
describe('A2-4: the lab and blood pressure limits are the ones they always were', () => {
  const TODAY = [
    // field, min, floor excluded, max, refusal below, refusal above
    ['hba1c', 9, false, 195, 'HbA1c must be at least 9 mmol/mol', 'HbA1c must be at most 195 mmol/mol'],
    ['ldlC', 0, true, 12.9, 'LDL-c must be above 0', 'LDL-c must be at most 12.9 mmol/L'],
    ['totalCholesterol', 0, true, 15, 'Total cholesterol must be above 0', 'Total cholesterol must be at most 15 mmol/L'],
    ['hdlC', 0, true, 5.2, 'HDL must be above 0', 'HDL must be at most 5.2 mmol/L'],
    ['triglycerides', 0, true, 22.6, 'Triglycerides must be above 0', 'Triglycerides must be at most 22.6 mmol/L'],
    ['apoB', 0, true, 3, 'ApoB must be above 0', 'ApoB must be at most 3 g/L'],
    ['creatinine', 10, false, 2650, 'Creatinine must be at least 10 µmol/L', 'Creatinine must be at most 2650 µmol/L'],
    ['psa', 0, false, 10000, 'PSA must be positive', 'PSA must be at most 10,000 ng/mL'],
    ['lpa', 0, false, 750, 'Lp(a) must be positive', 'Lp(a) must be at most 750 nmol/L'],
    ['systolicBp', 60, false, 250, 'Systolic BP must be at least 60 mmHg', 'Systolic BP must be at most 250 mmHg'],
    ['diastolicBp', 40, false, 150, 'Diastolic BP must be at least 40 mmHg', 'Diastolic BP must be at most 150 mmHg'],
    ['labEgfr', 1, false, 200, 'eGFR must be at least 1 mL/min/1.73m²', 'eGFR must be at most 200 mL/min/1.73m²'],
  ] as const;
  const shape = healthInputSchema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string }[] } } }>;
  const refusal = (field: string, value: number) => {
    const r = shape[field].safeParse(value);
    return r.success ? null : r.error?.issues[0].message;
  };

  it.each(TODAY)('%s: min %s (excluded: %s), max %s', (field, min, excluded, max, below, above) => {
    expect(fieldBounds(field)).toEqual({ min, max });
    expect(refusal(field, min)).toBe(excluded ? below : null);
    expect(refusal(field, min - 0.001)).toBe(below);
    expect(refusal(field, max)).toBeNull();
    expect(refusal(field, max + 0.001)).toBe(above);
  });

  it('the table names every numeric field but the body measures and birth date', () => {
    const numeric = Object.keys(healthInputSchema.shape).filter((f) => fieldBounds(f));
    expect(numeric.sort()).toEqual([...TODAY.map(([f]) => f), 'heightCm', 'weightKg', 'waistCm', 'birthYear', 'birthMonth'].sort());
  });
});

// Untangle A2-4: the profile height and the identity-field ranges were literal copies too.
describe('A2-4: the profile height and identity ranges are the ones they always were', () => {
  it('the identity ranges for blood pressure and PSA', () => {
    expect(['systolicBp', 'diastolicBp', 'psa'].map(identityFieldRange)).toEqual([
      { min: 60, max: 250 }, { min: 40, max: 150 }, { min: 0, max: 10000 },
    ]);
  });

  it('the profile height takes 50 to 250 with Zod\'s own words', () => {
    const height = profileUpdateSchema.shape.height;
    expect([50, 250].map((v) => height.safeParse(v).success)).toEqual([true, true]);
    expect([49.999, 250.001].map((v) => height.safeParse(v).error?.issues[0].message)).toEqual([
      'Too small: expected number to be >=50', 'Too big: expected number to be <=250',
    ]);
  });
});
