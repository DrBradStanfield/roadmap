import { describe, it, expect } from 'vitest';
import {
  calculateIBW,
  calculateBMI,
  calculateAge,
  isKnownMinor,
  knownMinorOf,
  getBMICategory,
  calculateHealthResults,
  calculateEGFR,
  getEgfrStatus,
  getLpaStatus,
  getLipidStatus,
  getProteinRate,
} from './calculations';
import { generateSuggestions } from './suggestions';
import { planMeasures } from './plan-measures';
import type { SuggestionInputs } from './types';
import { getBmiEvidence } from './evidence';
import { LDL_THRESHOLDS, NON_HDL_THRESHOLDS, waistToHeightRatio, isWaistToHeightElevated, elevatedWaistFromCm } from './units';

describe('calculateIBW (Ideal Body Weight — Peterson 2016)', () => {
  it('calculates correctly for average height male', () => {
    // 175cm male (BMI target 24): 2.2*24 + 3.5*24*(1.75-1.5) = 52.8 + 21.0 = 73.8
    const ibw = calculateIBW(175, 'male');
    expect(ibw).toBeCloseTo(73.8, 1);
  });

  it('calculates correctly for average height female', () => {
    // 165cm female (BMI target 22): 2.2*22 + 3.5*22*(1.65-1.5) = 48.4 + 11.55 = 59.95
    const ibw = calculateIBW(165, 'female');
    expect(ibw).toBeCloseTo(59.95, 1);
  });

  it('returns minimum of 30kg for very short heights', () => {
    const ibw = calculateIBW(100, 'male');
    expect(ibw).toBe(30);
  });

  it('handles tall male correctly', () => {
    // 190cm male: 2.2*24 + 3.5*24*(1.9-1.5) = 52.8 + 33.6 = 86.4
    const ibw = calculateIBW(190, 'male');
    expect(ibw).toBeCloseTo(86.4, 1);
  });

  it('uses sex-specific BMI targets', () => {
    // At same height, male (BMI 24) should be higher than female (BMI 22)
    const male = calculateIBW(175, 'male');
    const female = calculateIBW(175, 'female');
    expect(male).toBeGreaterThan(female);
    // Male: 73.8, Female: 67.65
    expect(male).toBeCloseTo(73.8, 1);
    expect(female).toBeCloseTo(67.65, 1);
  });
});

// The protein target, on the production path: planMeasures, which calculateHealthResults builds on.
describe('protein target', () => {
  const NOW = new Date('2026-06-01T12:00:00Z');
  /** A man whose ideal body weight is `ibwKg` (Peterson, target BMI 24: 52.8 + 84 × (height m − 1.5)). */
  const man = (ibwKg: number): SuggestionInputs => ({ sex: 'male', heightCm: (1.5 + (ibwKg - 52.8) / 84) * 100 });
  const target = (ibwKg: number, extra: Partial<SuggestionInputs> = {}) => planMeasures({ ...man(ibwKg), ...extra }, NOW).proteinTarget;

  it('calculates 1.2g per kg of IBW', () => {
    expect(target(70)).toBe(84);
    expect(target(60)).toBe(72);
    expect(target(80)).toBe(96);
    expect(calculateHealthResults(man(70), 'si', undefined, undefined, undefined, NOW).proteinTarget).toBe(84);
  });

  it('rounds to nearest whole number', () => {
    // 65.5 * 1.2 = 78.6 -> 79
    expect(target(65.5)).toBe(79);
  });

  it('drops to 1.0g per kg below an eGFR of 45', () => {
    expect(target(70, { labEgfr: 44 })).toBe(70);
    expect(target(70, { labEgfr: 45 })).toBe(84);
  });
});

describe('calculateBMI', () => {
  it('calculates BMI correctly for normal weight', () => {
    // 70kg, 175cm: 70 / (1.75)^2 = 70 / 3.0625 = 22.86
    const bmi = calculateBMI(70, 175);
    expect(bmi).toBeCloseTo(22.86, 1);
  });

  it('calculates BMI correctly for overweight', () => {
    // 90kg, 175cm: 90 / 3.0625 = 29.39
    const bmi = calculateBMI(90, 175);
    expect(bmi).toBeCloseTo(29.39, 1);
  });

  it('calculates BMI correctly for obese', () => {
    // 100kg, 170cm: 100 / 2.89 = 34.6
    const bmi = calculateBMI(100, 170);
    expect(bmi).toBeCloseTo(34.6, 1);
  });

  it('calculates BMI correctly for underweight', () => {
    // 50kg, 175cm: 50 / 3.0625 = 16.33
    const bmi = calculateBMI(50, 175);
    expect(bmi).toBeCloseTo(16.33, 1);
  });
});

describe('waistToHeightRatio', () => {
  it('calculates the ratio to 2 decimal places', () => {
    expect(waistToHeightRatio(80, 175)).toBe(0.46);
    expect(waistToHeightRatio(90, 175)).toBe(0.51);
  });

  it('identifies healthy ratio (< 0.5)', () => {
    const ratio = waistToHeightRatio(80, 170);
    expect(ratio).toBeLessThan(0.5);
  });

  it('identifies elevated ratio (> 0.5)', () => {
    const ratio = waistToHeightRatio(95, 170);
    expect(ratio).toBeGreaterThan(0.5);
  });
});

describe('calculateAge', () => {
  it('calculates age when birthday has passed this year', () => {
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;

    // If current month is > 1, use month 1 (January) - birthday has passed
    if (currentMonth > 1) {
      const age = calculateAge(currentYear - 30, 1);
      expect(age).toBe(30);
    }
  });

  it('calculates age when birthday has not passed this year', () => {
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;

    // If current month is < 12, use month 12 (December) - birthday hasn't passed
    if (currentMonth < 12) {
      const age = calculateAge(currentYear - 30, 12);
      expect(age).toBe(29);
    }
  });

  it('returns 0 for future birth years', () => {
    const futureYear = new Date().getFullYear() + 1;
    expect(calculateAge(futureYear, 1)).toBe(0);
  });

  it('reads the clock it is given (US-07 AC6: the plan computes age at its own `now`)', () => {
    expect(calculateAge(1990, 6, new Date(2026, 4, 1))).toBe(35);
    expect(calculateAge(1990, 6, new Date(2026, 5, 1))).toBe(36);
  });

  // A2-1: guards the premise that ages are whole years, which the screening table's age-band boundaries
  // (breast `age < 45`, colorectal `age <= 75`) are written for.
  it('returns a whole number of years on any day', () => {
    for (let m = 1; m <= 12; m++) for (const day of [1, 15, 28]) expect(Number.isInteger(calculateAge(1981, m, new Date(2026, m - 1, day, 23, 59)))).toBe(true);
  });
});

// US-07 AC6 (2026-10-14): the adults-only gate. Amended 2026-10-14: a missing
// birth month is a minor until 1 January of the year after they turn 18
// (birthYear + 19), so no one counts as 18 early.
describe('isKnownMinor', () => {
  const OCT_2026 = new Date(2026, 9, 14, 12);

  it('known month: 18 in the month of the birthday, a minor the month before', () => {
    expect(isKnownMinor(2008, 10, OCT_2026)).toBe(false);
    expect(isKnownMinor(2008, 11, OCT_2026)).toBe(true);
  });

  it('missing month: a minor through 31 December of the year they turn 18', () => {
    expect(isKnownMinor(2008, undefined, OCT_2026)).toBe(true);
    expect(isKnownMinor(2008, undefined, new Date(2026, 11, 1, 12))).toBe(true);
    expect(isKnownMinor(2008, undefined, new Date(2026, 11, 31, 23, 59))).toBe(true);
  });

  it('missing month: an adult from 1 January of the year after', () => {
    expect(isKnownMinor(2008, undefined, new Date(Date.UTC(2027, 0, 1, 12)))).toBe(false);
  });

  // Adversary R6 (2026-10-14): the gate judges the date at UTC-12, the zone
  // furthest behind, so no one anywhere counts as 18 early. Fly runs in UTC,
  // and hosted get_plan read a US 17-year-old as 18 up to ~10 h early. The
  // instants below are absolute, so these pass in every machine zone.
  it('judges the date at UTC-12: 18 only once the birthday month has begun everywhere', () => {
    // Born November 2008. 1 November 05:00 UTC is still 31 October in the US.
    expect(isKnownMinor(2008, 11, new Date(Date.UTC(2026, 10, 1, 5)))).toBe(true);
    expect(isKnownMinor(2008, 11, new Date(Date.UTC(2026, 10, 1, 11, 59, 59)))).toBe(true);
    expect(isKnownMinor(2008, 11, new Date(Date.UTC(2026, 10, 1, 12)))).toBe(false);
  });

  it('judges the date at UTC-12 with no month: a minor until 1 January has begun everywhere', () => {
    expect(isKnownMinor(2008, undefined, new Date(Date.UTC(2027, 0, 1, 11, 59, 59)))).toBe(true);
    expect(isKnownMinor(2008, undefined, new Date(Date.UTC(2027, 0, 1, 12)))).toBe(false);
  });

  it('knownMinorOf judges the same instant the same way', () => {
    expect(knownMinorOf({ birthYear: 2008, birthMonth: 11 }, new Date(Date.UTC(2026, 10, 1, 5)))).toBe(true);
    expect(knownMinorOf({ birthYear: 2008 }, new Date(Date.UTC(2027, 0, 1, 11)))).toBe(true);
  });

  it('no birth year: not a known minor', () => {
    expect(isKnownMinor(undefined, undefined, OCT_2026)).toBe(false);
    expect(isKnownMinor(undefined, 3, OCT_2026)).toBe(false);
  });

  it('calculateHealthResults marks the gate at its own `now`; every other age keeps the January default', () => {
    const inputs = { heightCm: 170, sex: 'female' as const, weightKg: 60, birthYear: 2008 };
    const october = calculateHealthResults(inputs, 'si', undefined, undefined, undefined, OCT_2026);
    expect(october.age).toBe(18);
    expect(october.knownMinor).toBe(true);
    const nextYear = calculateHealthResults(inputs, 'si', undefined, undefined, undefined, new Date(Date.UTC(2027, 0, 1, 12)));
    expect(nextYear.age).toBe(19);
    expect(nextYear.knownMinor).toBeUndefined();
  });
});

// US-07 AC6: every surface asks the gate one way, over the birth info the plan
// keeps: a birth year or month out of the plan's bounds is dropped first.
describe('knownMinorOf', () => {
  const OCT_2026 = new Date(2026, 9, 14, 12);

  it('valid birth info: the gate itself', () => {
    expect(knownMinorOf({ birthYear: 2008, birthMonth: 11 }, OCT_2026)).toBe(true);
    expect(knownMinorOf({ birthYear: 2008, birthMonth: 10 }, OCT_2026)).toBe(false);
    expect(knownMinorOf({}, OCT_2026)).toBe(false);
  });

  it('a birth year out of bounds is no age, as in the plan: not a minor', () => {
    // Two years on: the cap is the year at UTC+14, so next year is in bounds from 10:00Z on 31 December.
    expect(knownMinorOf({ birthYear: new Date().getFullYear() + 2, birthMonth: 1 })).toBe(false);
    expect(knownMinorOf({ birthYear: 1899 }, OCT_2026)).toBe(false);
  });

  it('a birth month out of bounds is no month: the strict missing-month rule', () => {
    expect(knownMinorOf({ birthYear: 2008, birthMonth: 13 }, OCT_2026)).toBe(true);
    expect(knownMinorOf({ birthYear: 2008, birthMonth: 13 }, new Date(Date.UTC(2027, 0, 1, 12)))).toBe(false);
  });
});

describe('getBMICategory', () => {
  it('classifies underweight correctly', () => {
    expect(getBMICategory(16)).toBe('Underweight');
    expect(getBMICategory(18.4)).toBe('Underweight');
  });

  it('classifies normal correctly', () => {
    expect(getBMICategory(18.5)).toBe('Normal');
    expect(getBMICategory(22)).toBe('Normal');
    expect(getBMICategory(24.9)).toBe('Normal');
  });

  it('classifies overweight correctly when no WHtR provided', () => {
    expect(getBMICategory(25)).toBe('Overweight');
    expect(getBMICategory(27)).toBe('Overweight');
    expect(getBMICategory(29.9)).toBe('Overweight');
  });

  it('classifies BMI 25-29.9 as Normal when WHtR < 0.5 (healthy body composition)', () => {
    expect(getBMICategory(26.5, 0.45)).toBe('Normal');
    expect(getBMICategory(25, 0.49)).toBe('Normal');
    expect(getBMICategory(29.9, 0.42)).toBe('Normal');
  });

  it('classifies BMI 25-29.9 as Overweight when WHtR >= 0.5 (central adiposity)', () => {
    expect(getBMICategory(26.5, 0.55)).toBe('Overweight');
    expect(getBMICategory(25, 0.5)).toBe('Overweight');
    expect(getBMICategory(29.9, 0.6)).toBe('Overweight');
  });

  it('does not reclassify BMI >= 30 regardless of WHtR', () => {
    expect(getBMICategory(31, 0.45)).toBe('Obese (Class I)');
    expect(getBMICategory(36, 0.42)).toBe('Obese (Class II)');
    expect(getBMICategory(41, 0.48)).toBe('Obese (Class III)');
  });

  it('does not reclassify BMI < 25 regardless of WHtR', () => {
    expect(getBMICategory(22, 0.55)).toBe('Normal');
    expect(getBMICategory(18.4, 0.6)).toBe('Underweight');
  });

  it('classifies obese classes correctly', () => {
    expect(getBMICategory(30)).toBe('Obese (Class I)');
    expect(getBMICategory(35)).toBe('Obese (Class II)');
    expect(getBMICategory(40)).toBe('Obese (Class III)');
    expect(getBMICategory(45)).toBe('Obese (Class III)');
  });
});

// US-07 AC1: the BMI tile's evidence asks for a waist at BMI 25–29.9 when
// there is none. It never states a reclassification: that note was
// unreachable before 2026-09-28, uncited, and contradicted the GLP-1 card for
// a raised marker at BMI 26 with a healthy waist, so it was deleted.
describe('getBmiEvidence', () => {
  it.each([[26, 0.45], [29.9, 0.49], [26, 0.5], [22, 0.45], [31, 0.45]])(
    'BMI %s with a ratio of %s: no reclassification note', (bmi, whr) => {
      const evidence = getBmiEvidence(bmi, 'male', whr);
      expect(evidence.reason).not.toContain('reclassifies you as Normal');
      expect(evidence.guidelines).toEqual([]);
    });

  it('asks for a waist at BMI 25–29.9 with none on record, and only then', () => {
    expect(getBmiEvidence(26, 'female').reason).toContain('Measuring your waist circumference');
    expect(getBmiEvidence(24, 'female').reason).not.toContain('Measuring your waist circumference');
    expect(getBmiEvidence(26, 'female').guidelines).toEqual(['AACE 2025']);
    expect(getBmiEvidence(24, 'female').guidelines).toEqual([]);
  });
});

describe('calculateEGFR (CKD-EPI 2021)', () => {
  // Reference values verified against NIDDK CKD-EPI calculator
  it('calculates eGFR for 50yo male with creatinine 80 µmol/L (~0.9 mg/dL)', () => {
    const egfr = calculateEGFR(80, 50, 'male');
    // 0.9 mg/dL is at the kappa boundary for males
    expect(egfr).toBeGreaterThan(90);
    expect(egfr).toBeLessThan(105);
  });

  it('calculates eGFR for 50yo female with creatinine 62 µmol/L (~0.7 mg/dL)', () => {
    const egfr = calculateEGFR(62, 50, 'female');
    // 0.7 mg/dL is at the kappa boundary for females
    expect(egfr).toBeGreaterThan(90);
    expect(egfr).toBeLessThan(115);
  });

  it('returns lower eGFR for high creatinine', () => {
    const egfr = calculateEGFR(200, 50, 'male'); // ~2.26 mg/dL
    expect(egfr).toBeLessThan(35);
  });

  it('returns lower eGFR for older age', () => {
    const young = calculateEGFR(80, 30, 'male');
    const old = calculateEGFR(80, 80, 'male');
    expect(old).toBeLessThan(young);
  });

  it('produces different results for male vs female', () => {
    const male = calculateEGFR(80, 50, 'male');
    const female = calculateEGFR(80, 50, 'female');
    expect(male).not.toEqual(female);
  });
});

describe('calculateHealthResults', () => {
  it('calculates basic results with minimum inputs', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
    });

    expect(results.heightCm).toBe(175);
    expect(results.idealBodyWeight).toBeCloseTo(73.8, 0);
    expect(results.proteinTarget).toBe(89);
    expect(results.bmi).toBeUndefined();
    expect(results.waistToHeightRatio).toBeUndefined();
    expect(results.age).toBeUndefined();
    expect(results.suggestions.length).toBeGreaterThan(0);
  });

  it('includes BMI when weight is provided', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      weightKg: 70,
      sex: 'male',
    });

    expect(results.bmi).toBeCloseTo(22.9, 0);
  });

  it('includes waist-to-height when waist is provided', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      waistCm: 85,
      sex: 'male',
    });

    expect(results.waistToHeightRatio).toBeCloseTo(0.49, 1);
  });

  it('includes age when birth info is provided', () => {
    const currentYear = new Date().getFullYear();
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
      birthYear: currentYear - 35,
      birthMonth: 1,
    });

    // Age should be approximately 35 (depending on current month)
    expect(results.age).toBeGreaterThanOrEqual(34);
    expect(results.age).toBeLessThanOrEqual(35);
  });

  it('rounds BMI to 1 decimal place', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      weightKg: 70,
      sex: 'male',
    });

    const decimalPlaces = (results.bmi!.toString().split('.')[1] || '').length;
    expect(decimalPlaces).toBeLessThanOrEqual(1);
  });

  it('includes eGFR when creatinine + age are available', () => {
    const currentYear = new Date().getFullYear();
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
      birthYear: currentYear - 50,
      birthMonth: 1,
      creatinine: 80, // µmol/L
    });

    expect(results.eGFR).toBeDefined();
    expect(results.eGFR).toBeGreaterThan(85);
    expect(results.eGFR).toBeLessThan(110);
    expect(Number.isInteger(results.eGFR)).toBe(true);
  });

  it('does not include eGFR without birth info', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
      creatinine: 80,
    });

    expect(results.eGFR).toBeUndefined();
  });

  it('passes through apoB when provided', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
      apoB: 0.6,
    });

    expect(results.apoB).toBe(0.6);
  });

  it('passes through ldlC when provided', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
      ldlC: 2.5,
    });

    expect(results.ldlC).toBe(2.5);
  });

  it('calculates non-HDL when total > HDL', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
      totalCholesterol: 5.0,
      hdlC: 1.5,
    });
    expect(results.nonHdlCholesterol).toBe(3.5);
  });

  it('does not produce negative non-HDL when HDL > total (data entry error)', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
      totalCholesterol: 2.0,
      hdlC: 4.0,
    });
    expect(results.nonHdlCholesterol).toBeUndefined();
  });

  it('does not include apoB or ldlC when not provided', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
    });

    expect(results.apoB).toBeUndefined();
    expect(results.ldlC).toBeUndefined();
  });

  it('rounds waist-to-height ratio to 2 decimal places', () => {
    const results = calculateHealthResults({
      heightCm: 175,
      waistCm: 85,
      sex: 'male',
    });

    const decimalPlaces = (results.waistToHeightRatio!.toString().split('.')[1] || '').length;
    expect(decimalPlaces).toBeLessThanOrEqual(2);
  });

  it('adjusts protein target to 1.0g/kg when eGFR < 45 (CKD Stage 3b+)', () => {
    const currentYear = new Date().getFullYear();
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
      birthYear: currentYear - 70,
      birthMonth: 1,
      creatinine: 200, // µmol/L — high creatinine → low eGFR
    });

    expect(results.eGFR).toBeDefined();
    expect(results.eGFR!).toBeLessThan(45);
    // IBW for 175cm male ≈ 73.8kg → 1.0g/kg = 74g (vs 89g at 1.2g/kg)
    expect(results.proteinTarget).toBe(74);
  });

  it('keeps standard 1.2g/kg protein when eGFR >= 45', () => {
    const currentYear = new Date().getFullYear();
    const results = calculateHealthResults({
      heightCm: 175,
      sex: 'male',
      birthYear: currentYear - 50,
      birthMonth: 1,
      creatinine: 80, // µmol/L — normal creatinine → normal eGFR
    });

    expect(results.eGFR).toBeDefined();
    expect(results.eGFR!).toBeGreaterThanOrEqual(45);
    expect(results.proteinTarget).toBe(89);
  });

  it('results.suggestions matches a direct generateSuggestions call', () => {
    const inputs = { heightCm: 175, sex: 'male' as const, weightKg: 90, ldlC: 4.5 };
    const medications = { statin: { drug: 'none', dose: null } };
    const results = calculateHealthResults(inputs, 'si', medications);
    const directSuggestions = generateSuggestions(inputs, results, 'si', medications);
    expect(results.suggestions).toEqual(directSuggestions);
  });
});

describe('getEgfrStatus', () => {
  it('classifies Normal (≥70)', () => {
    expect(getEgfrStatus(70)).toBe('Normal');
    expect(getEgfrStatus(100)).toBe('Normal');
  });

  it('classifies Low Normal (60-69)', () => {
    expect(getEgfrStatus(60)).toBe('Low Normal');
    expect(getEgfrStatus(69)).toBe('Low Normal');
  });

  it('classifies Mildly to Moderately Decreased (45-59, G3a)', () => {
    expect(getEgfrStatus(45)).toBe('Mildly to Moderately Decreased');
    expect(getEgfrStatus(59)).toBe('Mildly to Moderately Decreased');
  });

  it('classifies Moderately to Severely Decreased (30-44, G3b)', () => {
    expect(getEgfrStatus(30)).toBe('Moderately to Severely Decreased');
    expect(getEgfrStatus(44)).toBe('Moderately to Severely Decreased');
  });

  it('classifies Severely Decreased (15-29)', () => {
    expect(getEgfrStatus(15)).toBe('Severely Decreased');
    expect(getEgfrStatus(29)).toBe('Severely Decreased');
  });

  it('classifies Kidney Failure (<15)', () => {
    expect(getEgfrStatus(14)).toBe('Kidney Failure');
    expect(getEgfrStatus(0)).toBe('Kidney Failure');
  });
});

describe('getLpaStatus', () => {
  it('classifies Normal (<75)', () => {
    expect(getLpaStatus(50)).toBe('Normal');
    expect(getLpaStatus(74)).toBe('Normal');
  });

  it('classifies Borderline (75-124)', () => {
    expect(getLpaStatus(75)).toBe('Borderline');
    expect(getLpaStatus(124)).toBe('Borderline');
  });

  it('classifies Elevated (≥125)', () => {
    expect(getLpaStatus(125)).toBe('Elevated');
    expect(getLpaStatus(200)).toBe('Elevated');
  });
});

describe('getLipidStatus', () => {
  const thresholds3 = { borderline: 2.6, high: 3.4, veryHigh: 4.9 };
  const thresholds2 = { borderline: 0.9, high: 1.2 };

  it('classifies Optimal (below borderline)', () => {
    expect(getLipidStatus(2.0, thresholds3)).toBe('Optimal');
    expect(getLipidStatus(0.8, thresholds2)).toBe('Optimal');
  });

  it('classifies Borderline', () => {
    expect(getLipidStatus(2.6, thresholds3)).toBe('Borderline');
    expect(getLipidStatus(0.9, thresholds2)).toBe('Borderline');
  });

  it('classifies High', () => {
    expect(getLipidStatus(3.4, thresholds3)).toBe('High');
    expect(getLipidStatus(1.2, thresholds2)).toBe('High');
  });

  it('classifies Very High when veryHigh threshold exists', () => {
    expect(getLipidStatus(4.9, thresholds3)).toBe('Very High');
  });

  it('returns High (not Very High) when veryHigh threshold is absent', () => {
    expect(getLipidStatus(5.0, thresholds2)).toBe('High');
  });

  // US-07 AC5: the LDL and non-HDL tiles call a value optimal only below the
  // plan's targets (1.4 and 1.6 mmol/L); up to Borderline they say "Above optimal".
  it.each([
    [1.39, 'Optimal'], [1.4, 'Above optimal'], [3.2, 'Above optimal'],
    // The Borderline line is 130 mg/dL, 3.3618 mmol/L: 3.36 falls just under it.
    [3.36, 'Above optimal'], [LDL_THRESHOLDS.borderline, 'Borderline'], [3.37, 'Borderline'],
    [LDL_THRESHOLDS.high, 'High'], [LDL_THRESHOLDS.veryHigh, 'Very High'],
  ])('LDL %s is %s (US-07 AC5)', (value, status) => {
    expect(getLipidStatus(value, LDL_THRESHOLDS)).toBe(status);
  });

  it.each([
    [1.5, 'Optimal'], [1.59, 'Optimal'], [1.6, 'Above optimal'], [4.1, 'Above optimal'], [4.14, 'Borderline'],
    [NON_HDL_THRESHOLDS.high, 'High'], [NON_HDL_THRESHOLDS.veryHigh, 'Very High'],
  ])('non-HDL %s is %s (US-07 AC5)', (value, status) => {
    expect(getLipidStatus(value, NON_HDL_THRESHOLDS)).toBe(status);
  });
});

describe('getProteinRate', () => {
  it('returns 1.0 when eGFR < 45 (CKD 3b+)', () => {
    expect(getProteinRate(44)).toBe(1.0);
    expect(getProteinRate(10)).toBe(1.0);
  });

  it('returns 1.2 when eGFR >= 45', () => {
    expect(getProteinRate(45)).toBe(1.2);
    expect(getProteinRate(100)).toBe(1.2);
  });

  it('returns 1.2 when eGFR is undefined', () => {
    expect(getProteinRate(undefined)).toBe(1.2);
    expect(getProteinRate()).toBe(1.2);
  });
});

// US-06 AC5: the vitals matrix grades the waist by the plan's own rule. The
// plan rounds the waist-to-height ratio to 2 decimals, then counts 0.50 and
// above as elevated, so at 178 cm a waist of 88.6 cm (0.4978) is elevated.
describe('the waist-to-height rule the plan and the matrix share (US-06 AC5)', () => {
  it('rounds to 2 decimals before comparing with 0.5', () => {
    expect(waistToHeightRatio(88.6, 178)).toBe(0.5);
    expect(isWaistToHeightElevated(waistToHeightRatio(88.6, 178))).toBe(true);
    expect(isWaistToHeightElevated(waistToHeightRatio(88.1, 178))).toBe(false);
    expect(calculateHealthResults({ heightCm: 178, sex: 'male', waistCm: 88.6 }).waistToHeightRatio).toBe(0.5);
  });

  it('elevatedWaistFromCm is where the rule turns, at every height', () => {
    for (let h = 120; h <= 230; h += 0.5) {
      const from = elevatedWaistFromCm(h);
      expect(isWaistToHeightElevated(waistToHeightRatio(from + 0.001, h)), `${h} cm`).toBe(true);
      expect(isWaistToHeightElevated(waistToHeightRatio(from - 0.001, h)), `${h} cm`).toBe(false);
    }
    expect(elevatedWaistFromCm(178)).toBeCloseTo(88.11, 2);
  });
});
