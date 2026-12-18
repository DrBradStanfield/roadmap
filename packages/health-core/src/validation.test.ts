import { describe, it, expect, vi, afterEach } from 'vitest';
import { IMPORT_LIMITS } from './import-hints';
import { convertValidationErrorsToUnits, getValidationErrors, validateHealthInputs, birthKept, birthInFuture, birthRefusedMessage, healthInputSchema, METRIC_TYPES, labImportPageSchema, medicationSchema, screeningSchema, profileUpdateSchema, measurementSchema, validateInputValue, isBirthYearClearlyInvalid, sanitizeInputs, excludedInputFields } from './validation';
import { UNIT_DEFS } from './units';
import { METRIC_TO_FIELD } from './mappings';

// ---------------------------------------------------------------------------
// Client-side input validation (identity fields only — no unit conversion)
// ---------------------------------------------------------------------------

describe('validateInputValue', () => {
  // Birth year bug reproduction: user entered 2980
  it('rejects birth year 2980 (reported bug)', () => {
    expect(validateInputValue('birthYear', 2980)).toBeUndefined();
  });

  it('rejects birth year in the future', () => {
    // Two years on: the cap is the year at UTC+14, so next year is in bounds from 10:00Z on 31 December.
    expect(validateInputValue('birthYear', new Date().getFullYear() + 2)).toBeUndefined();
  });

  it('accepts valid birth year', () => {
    expect(validateInputValue('birthYear', 1985)).toBe(1985);
  });

  it('rejects birth year below 1900', () => {
    expect(validateInputValue('birthYear', 1800)).toBeUndefined();
  });

  it('accepts current year as birth year (boundary)', () => {
    expect(validateInputValue('birthYear', new Date().getFullYear())).toBe(new Date().getFullYear());
  });

  it('accepts 1900 as birth year (boundary)', () => {
    expect(validateInputValue('birthYear', 1900)).toBe(1900);
  });

  // Blood pressure
  it('rejects systolic BP above max (250)', () => {
    expect(validateInputValue('systolicBp', 300)).toBeUndefined();
  });

  it('accepts systolic BP within range', () => {
    expect(validateInputValue('systolicBp', 120)).toBe(120);
  });

  it('accepts systolic BP at boundaries', () => {
    expect(validateInputValue('systolicBp', 60)).toBe(60);
    expect(validateInputValue('systolicBp', 250)).toBe(250);
  });

  it('rejects diastolic BP below min (40)', () => {
    expect(validateInputValue('diastolicBp', 20)).toBeUndefined();
  });

  it('accepts diastolic BP within range', () => {
    expect(validateInputValue('diastolicBp', 80)).toBe(80);
  });

  it('accepts diastolic BP at boundaries', () => {
    expect(validateInputValue('diastolicBp', 40)).toBe(40);
    expect(validateInputValue('diastolicBp', 150)).toBe(150);
  });

  // PSA
  // US-35 AC17 (Brad 2026-10-20): metastatic prostate cancer can read in the thousands.
  it('rejects PSA above max (10,000)', () => {
    expect(validateInputValue('psa', 10001)).toBeUndefined();
  });

  it('accepts PSA within range', () => {
    expect(validateInputValue('psa', 2.5)).toBe(2.5);
    expect(validateInputValue('psa', 150)).toBe(150);
    expect(validateInputValue('psa', 9999)).toBe(9999);
  });

  it('accepts PSA at boundaries', () => {
    expect(validateInputValue('psa', 0)).toBe(0);
    expect(validateInputValue('psa', 10000)).toBe(10000);
  });

  it('US-35 AC17 — the schema, the form range and the unit table agree on the PSA ceiling of 10,000 ng/mL', () => {
    expect(healthInputSchema.shape.psa.safeParse(9999).success).toBe(true);
    expect(healthInputSchema.shape.psa.safeParse(10000).success).toBe(true);
    const over = healthInputSchema.shape.psa.safeParse(10001);
    expect(over.success).toBe(false);
    expect(over.error?.issues[0]?.message).toBe('PSA must be at most 10,000 ng/mL');
    expect(UNIT_DEFS.psa.validationRange).toEqual({ si: { min: 0, max: 10000 }, conventional: { min: 0, max: 10000 } });
  });

  // The upload refusal names the unit table's end of the range (US-35 AC17),
  // and the record refuses on the schema: the two must be one range.
  it('US-35 AC17 — every core metric\'s schema bounds are its unit table\'s SI range', () => {
    for (const metric of METRIC_TYPES) {
      const { min, max, minExclusive } = UNIT_DEFS[metric].validationRange.si;
      const field = (healthInputSchema.shape as Record<string, { safeParse: (v: number) => { success: boolean } }>)[METRIC_TO_FIELD[metric]];
      // An exclusive floor (US-03 AC7) refuses the bound itself and takes the next number up.
      expect([min, max, min - 1e-6, max + 1e-6, min + 1e-6].map(v => field.safeParse(v).success), metric).toEqual([!minExclusive, true, false, false, true]);
    }
  });

  it('US-35 AC17 — a PSA message in US units keeps its comma (one unit in both systems)', () => {
    expect(convertValidationErrorsToUnits({ psa: 'PSA must be at most 10,000 ng/mL' }, 'conventional')).toEqual({ psa: 'PSA must be at most 10,000 ng/mL' });
  });

  // Edge cases
  it('returns undefined for undefined value', () => {
    expect(validateInputValue('birthYear', undefined)).toBeUndefined();
  });

  it('returns value as-is for unknown fields (no range defined)', () => {
    expect(validateInputValue('unknownField', 99999)).toBe(99999);
  });
});

describe('isBirthYearClearlyInvalid', () => {
  it('returns true for 4-digit year exceeding current year (2980)', () => {
    expect(isBirthYearClearlyInvalid(2980)).toBe(true);
  });

  it('returns false for partial years (2-3 digits)', () => {
    expect(isBirthYearClearlyInvalid(29)).toBe(false);
    expect(isBirthYearClearlyInvalid(298)).toBe(false);
  });

  it('returns false for valid 4-digit year', () => {
    expect(isBirthYearClearlyInvalid(1985)).toBe(false);
  });

  it('returns false for current year', () => {
    expect(isBirthYearClearlyInvalid(new Date().getFullYear())).toBe(false);
  });

  it('returns true for 5-digit number', () => {
    expect(isBirthYearClearlyInvalid(29800)).toBe(true);
  });
});

describe('convertValidationErrorsToUnits', () => {
  describe('SI unit system (no conversion)', () => {
    it('returns errors unchanged when unitSystem is si', () => {
      const errors = {
        weightKg: 'Weight must be at least 20 kg',
        heightCm: 'Height must be at least 50 cm',
      };
      const result = convertValidationErrorsToUnits(errors, 'si');
      expect(result).toEqual(errors);
    });
  });

  describe('Conventional (US) unit system', () => {
    // 20 kg is 44.09 lbs, and 44 lbs is refused: a bound rounds inward (US-35 AC17).
    it('converts weight from kg to lbs', () => {
      const errors = { weightKg: 'Weight must be at least 20 kg' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      expect(result.weightKg).toBe('Weight must be at least 45 lbs');
    });

    it('converts weight max from kg to lbs', () => {
      const errors = { weightKg: 'Weight must be at most 300 kg' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      expect(result.weightKg).toBe('Weight must be at most 661 lbs');
    });

    it('converts height from cm to inches', () => {
      const errors = { heightCm: 'Height must be at least 50 cm' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      expect(result.heightCm).toBe('Height must be at least 19.7 in');
    });

    it('converts height max from cm to inches', () => {
      const errors = { heightCm: 'Height must be at most 250 cm' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      expect(result.heightCm).toBe('Height must be at most 98.4 in');
    });

    it('converts waist from cm to inches', () => {
      const errors = { waistCm: 'Waist must be at least 40 cm' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      expect(result.waistCm).toBe('Waist must be at least 15.8 in');
    });

    it('converts HbA1c from mmol/mol to %', () => {
      const errors = { hba1c: 'HbA1c must be at least 9 mmol/mol' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      // 9 mmol/mol × 0.09148 + 2.152 ≈ 2.97%
      expect(result.hba1c).toContain('%');
      expect(result.hba1c).toMatch(/HbA1c must be at least \d+\.\d %/);
    });

    it('converts LDL from mmol/L to mg/dL', () => {
      const errors = { ldlC: 'LDL-c must be at most 12.9 mmol/L' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      // 12.9 × 38.67 = 498.8, and 499 mg/dL is refused: the bound rounds inward (US-35 AC17).
      expect(result.ldlC).toBe('LDL-c must be at most 498 mg/dL');
    });

    it('converts ApoB from g/L to mg/dL', () => {
      const errors = { apoB: 'ApoB must be at most 3 g/L' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      // 3 × 100 = 300
      expect(result.apoB).toBe('ApoB must be at most 300 mg/dL');
    });

    it('converts creatinine from µmol/L to mg/dL', () => {
      const errors = { creatinine: 'Creatinine must be at least 10 µmol/L' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      // 10 / 88.4 = 0.113, and 0.11 mg/dL is refused: the bound rounds inward (US-35 AC17).
      expect(result.creatinine).toBe('Creatinine must be at least 0.12 mg/dL');
    });

    it('does not convert blood pressure (same units)', () => {
      const errors = { systolicBp: 'Systolic BP must be at least 60 mmHg' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      expect(result.systolicBp).toBe('Systolic BP must be at least 60 mmHg');
    });
  });

  describe('Unknown fields', () => {
    it('returns unknown fields unchanged', () => {
      const errors = { unknownField: 'Some error message' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      expect(result.unknownField).toBe('Some error message');
    });
  });

  describe('Multiple errors', () => {
    it('converts multiple errors correctly', () => {
      const errors = {
        weightKg: 'Weight must be at least 20 kg',
        heightCm: 'Height must be at least 50 cm',
        ldlC: 'LDL-c must be at most 12.9 mmol/L',
      };
      const result = convertValidationErrorsToUnits(errors, 'conventional');

      expect(result.weightKg).toBe('Weight must be at least 45 lbs');
      expect(result.heightCm).toBe('Height must be at least 19.7 in');
      expect(result.ldlC).toBe('LDL-c must be at most 498 mg/dL');
    });
  });

  describe('Edge cases', () => {
    it('handles empty errors object', () => {
      const result = convertValidationErrorsToUnits({}, 'conventional');
      expect(result).toEqual({});
    });

    it('handles messages without units', () => {
      const errors = { sex: 'Please select male or female' };
      const result = convertValidationErrorsToUnits(errors, 'conventional');
      expect(result.sex).toBe('Please select male or female');
    });
  });
});

describe('medicationSchema', () => {
  // --- Bug 3 regression test ---
  // Before fix: sync-embed.liquid sent { medicationKey, value } instead of
  // { medicationKey, drugName }. The schema should reject the old format.
  it('rejects old sync-embed format with value instead of drugName (Bug 3)', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'statin',
      value: 'atorvastatin', // Bug 3: old format used 'value' not 'drugName'
    });
    expect(result.success).toBe(false);
  });

  it('accepts correct FHIR format with drugName', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'statin',
      drugName: 'atorvastatin',
      doseValue: 20,
      doseUnit: 'mg',
    });
    expect(result.success).toBe(true);
  });

  it('accepts medication status values (none, not_tolerated, not_yet)', () => {
    for (const status of ['none', 'not_tolerated', 'not_yet']) {
      const result = medicationSchema.safeParse({
        medicationKey: 'statin',
        drugName: status,
      });
      expect(result.success).toBe(true);
    }
  });

  it('rejects empty drugName', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'statin',
      drugName: '',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing drugName entirely', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'statin',
    });
    expect(result.success).toBe(false);
  });

  it('rejects unknown medication keys', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'aspirin',
      drugName: 'aspirin',
    });
    expect(result.success).toBe(false);
  });

  it('accepts all valid medication keys', () => {
    const validKeys = ['statin', 'ezetimibe', 'statin_escalation', 'pcsk9i', 'glp1', 'glp1_escalation', 'sglt2i', 'metformin'];
    for (const key of validKeys) {
      const result = medicationSchema.safeParse({
        medicationKey: key,
        drugName: 'test_drug',
      });
      expect(result.success).toBe(true);
    }
  });

  it('accepts nullable doseValue and doseUnit', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'ezetimibe',
      drugName: 'not_yet',
      doseValue: null,
      doseUnit: null,
    });
    expect(result.success).toBe(true);
  });
});

describe('screeningSchema', () => {
  it('accepts valid screening data', () => {
    const result = screeningSchema.safeParse({
      screeningKey: 'colorectal_method',
      value: 'colonoscopy_10yr',
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty value', () => {
    const result = screeningSchema.safeParse({
      screeningKey: 'colorectal_method',
      value: '',
    });
    expect(result.success).toBe(false);
  });

  it('rejects unknown screening keys', () => {
    const result = screeningSchema.safeParse({
      screeningKey: 'unknown_screening',
      value: 'some_value',
    });
    expect(result.success).toBe(false);
  });

  it('rejects value exceeding max length (500 chars)', () => {
    const result = screeningSchema.safeParse({
      screeningKey: 'colorectal_method',
      value: 'a'.repeat(501),
    });
    expect(result.success).toBe(false);
  });

  it('accepts value at max length (500 chars)', () => {
    const result = screeningSchema.safeParse({
      screeningKey: 'colorectal_method',
      value: 'a'.repeat(500),
    });
    expect(result.success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// String length limits (security hardening)
// ---------------------------------------------------------------------------

describe('profileUpdateSchema — string length limits', () => {
  it('rejects firstName exceeding 100 chars', () => {
    const result = profileUpdateSchema.safeParse({
      firstName: 'a'.repeat(101),
    });
    expect(result.success).toBe(false);
  });

  it('rejects lastName exceeding 100 chars', () => {
    const result = profileUpdateSchema.safeParse({
      lastName: 'a'.repeat(101),
    });
    expect(result.success).toBe(false);
  });

  it('accepts firstName at 100 chars', () => {
    const result = profileUpdateSchema.safeParse({
      firstName: 'a'.repeat(100),
    });
    expect(result.success).toBe(true);
  });

  it('accepts lastName at 100 chars', () => {
    const result = profileUpdateSchema.safeParse({
      lastName: 'a'.repeat(100),
    });
    expect(result.success).toBe(true);
  });
});

describe('medicationSchema — string length limits', () => {
  it('rejects drugName exceeding 100 chars', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'statin',
      drugName: 'a'.repeat(101),
    });
    expect(result.success).toBe(false);
  });

  it('accepts drugName at 100 chars', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'statin',
      drugName: 'a'.repeat(100),
    });
    expect(result.success).toBe(true);
  });

  it('rejects doseUnit exceeding 20 chars', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'statin',
      drugName: 'atorvastatin',
      doseValue: 10,
      doseUnit: 'a'.repeat(21),
    });
    expect(result.success).toBe(false);
  });

  it('accepts doseUnit at 20 chars', () => {
    const result = medicationSchema.safeParse({
      medicationKey: 'statin',
      drugName: 'atorvastatin',
      doseValue: 10,
      doseUnit: 'a'.repeat(20),
    });
    expect(result.success).toBe(true);
  });
});

describe('measurementSchema — string length limits', () => {
  it('rejects externalId exceeding 200 chars', () => {
    const result = measurementSchema.safeParse({
      metricType: 'weight',
      value: 75,
      externalId: 'a'.repeat(201),
    });
    expect(result.success).toBe(false);
  });

  it('accepts externalId at 200 chars', () => {
    const result = measurementSchema.safeParse({
      metricType: 'weight',
      value: 75,
      externalId: 'a'.repeat(200),
    });
    expect(result.success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Per-field sanitizing — one bad number costs its own field, never the record
// ---------------------------------------------------------------------------

describe('sanitizeInputs', () => {
  it('strips only the out-of-range field and keeps the rest', () => {
    const result = sanitizeInputs({ heightCm: 178, sex: 'male', ldlC: 9999, hdlC: 1.2 } as never);
    expect(result).toEqual({ heightCm: 178, sex: 'male', hdlC: 1.2 });
  });

  // A 0 is judged by its range, never dropped as falsy. Since US-03 AC7 a lipid
  // of 0 is out of range and stripped; PSA and Lp(a) of 0 are in range and kept.
  it('keeps zero values that are in range (psa 0 / lpa 0), and strips a lipid of 0', () => {
    const result = sanitizeInputs({ heightCm: 178, sex: 'male', psa: 0, lpa: 0, ldlC: 0, hdlC: 0 } as never);
    expect(result.psa).toBe(0);
    expect(result.lpa).toBe(0);
    expect('ldlC' in result).toBe(false);
    expect('hdlC' in result).toBe(false);
  });

  it('passes unknown keys through unchanged', () => {
    const result = sanitizeInputs({ heightCm: 178, unitSystem: 'si' } as never);
    expect((result as Record<string, unknown>).unitSystem).toBe('si');
  });

  it('strips unusable required fields too', () => {
    expect(sanitizeInputs({ heightCm: 9999, sex: 'male' } as never)).toEqual({ sex: 'male' });
  });
});

describe('excludedInputFields', () => {
  it('names the schema fields that sanitizeInputs drops', () => {
    expect(excludedInputFields({ heightCm: 178, sex: 'male', ldlC: 9999 } as never)).toEqual(['ldlC']);
  });

  it('US-07 AC6: never names a field with no value (a known minor\'s chat context can lack sex or height)', () => {
    expect(excludedInputFields({ heightCm: undefined, sex: undefined, ldlC: 9999 } as never)).toEqual(['ldlC']);
  });

  it('never names an unknown key (they are not schema fields)', () => {
    expect(excludedInputFields({ heightCm: 178, unitSystem: 'si', junk: {} } as never)).toEqual([]);
  });

  it('is empty when every field is valid', () => {
    expect(excludedInputFields({ heightCm: 178, sex: 'male', ldlC: 2.1 } as never)).toEqual([]);
  });
});

describe('sanitizeInputs — prototype-chain keys', () => {
  // `key in shape` walks the prototype chain: '__proto__' (an OWN property on
  // any JSON.parse'd object that carries it) and 'constructor' both resolve to
  // Object.prototype members, which have no .safeParse — a TypeError on every
  // chat turn, reachable by any storefront visitor. Own-properties only.
  const PROTO_PAYLOAD = () => JSON.parse('{"heightCm":180,"sex":"male","__proto__":1}');

  it('neither keeps nor names __proto__', () => {
    const result = sanitizeInputs(PROTO_PAYLOAD());
    expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(false);
    expect(excludedInputFields(PROTO_PAYLOAD())).toEqual([]);
    expect(result).toEqual({ heightCm: 180, sex: 'male' });
  });

  it('passes other Object.prototype names through as unknown keys', () => {
    const payload = { heightCm: 180, sex: 'male', constructor: 1, toString: 2, valueOf: 3 } as never;
    expect(() => sanitizeInputs(payload)).not.toThrow();
    expect(excludedInputFields(payload)).toEqual([]);
  });
});

describe('US-12 AC13: labImportPageSchema caps a text page, not an image', () => {
  it('takes a text page up to 100,000 characters and refuses one longer', () => {
    expect(IMPORT_LIMITS.websiteTextPageChars).toBe(100_000);
    expect(labImportPageSchema.safeParse({ type: 'text', content: 'a'.repeat(100_000) }).success).toBe(true);
    expect(labImportPageSchema.safeParse({ type: 'text', content: 'a'.repeat(100_001) }).success).toBe(false);
  });
  it('still takes an image page of any length, as its base64 runs far past that', () => {
    expect(labImportPageSchema.safeParse({ type: 'image', content: 'A'.repeat(500_000), mimeType: 'image/jpeg' }).success).toBe(true);
  });
});

describe('US-03 — form messages keep their words across the zod 4 upgrade', () => {
  it('a missing height reads "Required", a wrong sex the field\'s own sentence; a missing sex is no error (US-07 AC8)', () => {
    expect(getValidationErrors(validateHealthInputs({}).errors!)).toEqual({ heightCm: 'Required' });
    const wrong = validateHealthInputs({ heightCm: 170, sex: 'other' as unknown as 'male' });
    expect(getValidationErrors(wrong.errors!)).toEqual({ sex: 'Please select male or female' });
  });

  it('an infinite number is refused by the range it breaks, as zod 3 did', () => {
    const result = validateHealthInputs({ heightCm: Infinity, sex: 'male', ldlC: -Infinity });
    expect(getValidationErrors(result.errors!)).toEqual({ heightCm: 'Height must be at most 250 cm', ldlC: 'LDL-c must be above 0' });
  });
});

// US-03 AC7 (Brad, 2026-10-31): zero is not a real lipid or ApoB result, so
// the five refuse it; any positive value still saves; PSA and Lp(a) keep 0.
describe('US-03 AC7 — lipids and ApoB refuse 0; PSA and Lp(a) take it', () => {
  const ZERO_REFUSED = { ldlC: 'LDL-c must be above 0', totalCholesterol: 'Total cholesterol must be above 0', hdlC: 'HDL must be above 0', triglycerides: 'Triglycerides must be above 0', apoB: 'ApoB must be above 0' };

  it('validateHealthInputs refuses 0 for each of the five, in plain words', () => {
    const result = validateHealthInputs({ heightCm: 178, sex: 'male', ldlC: 0, totalCholesterol: 0, hdlC: 0, triglycerides: 0, apoB: 0 });
    expect(result.success).toBe(false);
    expect(getValidationErrors(result.errors!)).toEqual(ZERO_REFUSED);
  });

  it('the message is the same in US units', () => {
    expect(convertValidationErrorsToUnits(ZERO_REFUSED, 'conventional')).toEqual(ZERO_REFUSED);
  });

  it('a tiny positive value still passes: no clinical floor above zero', () => {
    const result = validateHealthInputs({ heightCm: 178, sex: 'male', ldlC: 0.2, totalCholesterol: 0.01, hdlC: 0.05, triglycerides: 0.01, apoB: 0.01 });
    expect(result.success).toBe(true);
  });

  it('PSA and Lp(a) still take 0', () => {
    const result = validateHealthInputs({ heightCm: 178, sex: 'male', psa: 0, lpa: 0 });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ psa: 0, lpa: 0 });
  });

  it('the unit table marks the five floors exclusive in both systems, and only those', () => {
    const exclusive = METRIC_TYPES.filter(m => UNIT_DEFS[m].validationRange.si.minExclusive);
    expect(exclusive).toEqual(['ldl', 'total_cholesterol', 'hdl', 'triglycerides', 'apob']);
    for (const m of exclusive) expect(UNIT_DEFS[m].validationRange.conventional).toMatchObject({ min: 0, minExclusive: true });
  });
});

describe('US-54 AC5b — the birth year maximum is this year when checked, not when the module loaded', () => {
  afterEach(() => vi.useRealTimers());
  // A tab or server left running across New Year. The hours keep each instant
  // in its year from UTC-12 to UTC+14.
  it('a year refused on 31 December is accepted on 1 January', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T08:00:00Z'));
    expect(healthInputSchema.shape.birthYear.safeParse(2027).success).toBe(false);
    expect(profileUpdateSchema.shape.birthYear.safeParse(2027).success).toBe(false);
    expect(validateInputValue('birthYear', 2027)).toBeUndefined();
    vi.setSystemTime(new Date('2027-01-01T13:00:00Z'));
    expect(healthInputSchema.shape.birthYear.safeParse(2027).success).toBe(true);
    expect(profileUpdateSchema.shape.birthYear.safeParse(2027).success).toBe(true);
    expect(validateInputValue('birthYear', 2027)).toBe(2027);
    expect(healthInputSchema.shape.birthYear.safeParse(2028).error?.issues[0]?.message).toBe('Birth year cannot be in the future');
  });

  it('checks both birth fields at the supplied UTC+14 boundary even when the wall clock disagrees', () => {
    const before = '2026-12-31T09:59:59Z';
    const after = '2026-12-31T10:00:00Z';
    const inputs = { heightCm: 178, birthYear: 2027, birthMonth: 1 };
    vi.useFakeTimers({ now: new Date(after), toFake: ['Date'] });
    expect(birthKept({ birthYear: 2027 }, before)).toBe(false);
    expect(birthKept(inputs, before)).toBe(false);
    expect(getValidationErrors(validateHealthInputs(inputs, before).errors!)).toEqual({ birthYear: 'Birth year cannot be in the future' });

    vi.setSystemTime(new Date(before));
    expect(birthKept({ birthYear: 2027 }, after)).toBe(true);
    expect(birthKept(inputs, after)).toBe(true);
    expect(validateHealthInputs(inputs, after).success).toBe(true);
    expect(getValidationErrors(validateHealthInputs({ ...inputs, birthMonth: 2 }, after).errors!)).toEqual({ birthMonth: 'Your birth month cannot be in the future.' });
  });

  it('the year turns when the month rule does: in the zone furthest ahead (UTC+14)', () => {
    vi.useFakeTimers();
    // 09:00 UTC on 31 December is 23:00 at UTC+14. 10:30 UTC is 1 January only
    // at UTC+14: still 31 December at UTC+13 (New Zealand summer), where this runs.
    vi.setSystemTime(new Date('2026-12-31T09:00:00Z'));
    expect(healthInputSchema.shape.birthYear.safeParse(2027).success).toBe(false);
    expect(birthInFuture(2027, 1, new Date())).toBe(true);
    vi.setSystemTime(new Date('2026-12-31T10:30:00Z'));
    expect(birthInFuture(2027, 1, new Date())).toBe(false);
    expect(healthInputSchema.shape.birthYear.safeParse(2027).success).toBe(true);
    expect(profileUpdateSchema.shape.birthYear.safeParse(2027).success).toBe(true);
    expect(validateInputValue('birthYear', 2027)).toBe(2027);
  });
});

describe('US-54 AC5b — a birth month in the future is refused on the month', () => {
  // 31 Aug 11:00 UTC is already 1 September in Kiribati (UTC+14).
  const AHEAD = '2026-08-31T11:00:00Z';
  const BEHIND = '2026-08-31T09:00:00Z';
  const person = { heightCm: 178, sex: 'male' as const };

  it('birthInFuture judges the month the zone furthest ahead is in', () => {
    expect(birthInFuture(2026, 9, AHEAD)).toBe(false);
    expect(birthInFuture(2026, 9, BEHIND)).toBe(true);
    expect(birthInFuture(2026, 8, BEHIND)).toBe(false);
    expect(birthInFuture(2027, 1, AHEAD)).toBe(true);
    expect(birthInFuture(1990, 12, new Date(BEHIND))).toBe(false);
  });

  it('birthRefusedMessage names the refused month and year, or the year alone', () => {
    expect(birthRefusedMessage(2026, 10)).toBe('October 2026 is in the future, so it was not saved.');
    expect(birthRefusedMessage(2026, 1)).toBe('January 2026 is in the future, so it was not saved.');
    expect(birthRefusedMessage(2027)).toBe('2027 is in the future, so it was not saved.');
  });

  it('validateHealthInputs refuses the month with the person\'s words, and keeps the year', () => {
    const result = validateHealthInputs({ ...person, birthYear: 2026, birthMonth: 10 }, AHEAD);
    expect(result.success).toBe(false);
    expect(getValidationErrors(result.errors!)).toEqual({ birthMonth: 'Your birth month cannot be in the future.' });
    expect(validateHealthInputs({ ...person, birthYear: 2026, birthMonth: 9 }, AHEAD).success).toBe(true);
    // A year alone, or a month alone, is no pair.
    expect(validateHealthInputs({ ...person, birthMonth: 12 }, AHEAD).success).toBe(true);
    // A half the schema refuses is no half: only its own error shows.
    expect(getValidationErrors(validateHealthInputs({ ...person, birthYear: 2026, birthMonth: 13 }, AHEAD).errors!))
      .toEqual({ birthMonth: 'Month must be between 1 and 12' });
  });
});
