import type { HealthInputs, HealthResults, MedicationInputs, SuggestionInputs, ScreeningInputs } from './types';
import type { UnitSystem, MetricType } from './units';
import { CREATININE_FACTOR, EGFR_THRESHOLDS, LPA_THRESHOLDS, HBA1C_THRESHOLDS, waistToHeightRatio, isWaistToHeightElevated } from './units';
import { generateSuggestions } from './suggestions';
import { validateInputValue } from './validation';
import { limitOf } from './lab-limits';
import { BMI_THRESHOLDS } from './bmi-thresholds';

/**
 * Calculate Ideal Body Weight using the Peterson Formula (2016)
 * IBW = 2.2 × BMI_target + 3.5 × BMI_target × (height_m − 1.5)
 * Sex-specific target BMIs (mortality meta-analyses):
 * - Males: BMI 24 (optimal range 23-26)
 * - Females: BMI 22 (optimal range 20-23)
 */
export function calculateIBW(heightCm: number, sex: 'male' | 'female'): number {
  const bmiTarget = sex === 'male' ? 24 : 22;
  const heightM = heightCm / 100;
  const ibw = 2.2 * bmiTarget + 3.5 * bmiTarget * (heightM - 1.5);
  // Ensure IBW is at least a reasonable minimum
  return Math.max(ibw, 30);
}

/**
 * Calculate daily protein target
 * 1.2g per kg of ideal body weight
 */
export function calculateProteinTarget(ibwKg: number): number {
  return Math.round(ibwKg * 1.2);
}

/**
 * Calculate Body Mass Index
 * BMI = weight (kg) / height (m)²
 */
export function calculateBMI(weightKg: number, heightCm: number): number {
  const heightM = heightCm / 100;
  return weightKg / (heightM * heightM);
}

/**
 * Calculate age from birth year and month, at `now`
 */
export function calculateAge(birthYear: number, birthMonth: number, now = new Date()): number {
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1; // getMonth() is 0-indexed

  let age = currentYear - birthYear;

  // If birthday hasn't occurred yet this year, subtract 1
  if (currentMonth < birthMonth) {
    age--;
  }

  return Math.max(age, 0);
}

/**
 * Age on a YYYY-MM-DD day, by calculateAge's rule: a missing month is January.
 */
export function ageOnDay(birthYear: number, birthMonth: number | undefined, day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  return calculateAge(birthYear, birthMonth ?? 1, new Date(year, month - 1, date));
}

/**
 * The plan's adults-only gate (US-07 AC6): a known age under 18. For this gate
 * alone a missing birth month is a minor until 1 January of the year after
 * they turn 18 (birthYear + 19), and the date is judged at UTC-12, the zone
 * furthest behind, whatever zone this runs in (Fly runs in UTC). So no one
 * anywhere counts as 18 early. Every other age keeps the January default and
 * the local date, except the screening gates (`screeningAge`, UTC month).
 */
export function isKnownMinor(birthYear: number | undefined, birthMonth: number | undefined, now = new Date()): boolean {
  if (!birthYear) return false;
  const behind = new Date(now.getTime() - 12 * 3_600_000);
  const year = behind.getUTCFullYear();
  if (!birthMonth) return year - birthYear < 19;
  return year - birthYear - (behind.getUTCMonth() + 1 < birthMonth ? 1 : 0) < 18;
}

/** isKnownMinor judged on a YYYY-MM-DD day: noon UTC is that day at UTC-12. */
export function isKnownMinorOnDay(birthYear: number | undefined, birthMonth: number | undefined, day: string): boolean {
  return isKnownMinor(birthYear, birthMonth, new Date(`${day}T12:00:00Z`));
}

/** The birth info the plan keeps: a birth year or month outside the plan's bounds is dropped, as `computePlan` drops it. */
export const birthInBounds = (birth: { birthYear?: number; birthMonth?: number }) =>
  ({ birthYear: validateInputValue('birthYear', birth.birthYear), birthMonth: validateInputValue('birthMonth', birth.birthMonth) });

/**
 * The gate over the birth info the plan keeps (`birthInBounds`). Every surface
 * asks this one, so none calls someone a minor while the plan says unknown age.
 */
export function knownMinorOf(birth: { birthYear?: number; birthMonth?: number }, now = new Date()): boolean {
  const { birthYear, birthMonth } = birthInBounds(birth);
  return isKnownMinor(birthYear, birthMonth, now);
}

/**
 * Calculate eGFR using the CKD-EPI 2021 equation (race-free).
 * Creatinine input is in µmol/L (SI canonical). Internally converted to mg/dL.
 * Returns eGFR in mL/min/1.73m².
 */
export function calculateEGFR(creatinineUmolL: number, age: number, sex: 'male' | 'female'): number {
  const cr = creatinineUmolL / CREATININE_FACTOR; // convert to mg/dL

  if (sex === 'female') {
    const kappa = 0.7;
    const alpha = cr <= kappa ? -0.241 : -1.200;
    return 142 * Math.pow(cr / kappa, alpha) * Math.pow(0.9938, age) * 1.012;
  } else {
    const kappa = 0.9;
    const alpha = cr <= kappa ? -0.302 : -1.200;
    return 142 * Math.pow(cr / kappa, alpha) * Math.pow(0.9938, age);
  }
}

/**
 * Get BMI category, optionally adjusted by waist-to-height ratio.
 * Per AACE 2025 / NICE guidelines, BMI 25-29.9 with healthy WHtR (< 0.5)
 * is reclassified as "Normal" since central adiposity is absent.
 */
export function getBMICategory(bmi: number, waistToHeightRatio?: number): string {
  if (bmi < BMI_THRESHOLDS.normal) return 'Underweight';
  if (bmi < BMI_THRESHOLDS.overweight) return 'Normal';
  if (bmi < BMI_THRESHOLDS.obese) {
    if (waistToHeightRatio !== undefined && !isWaistToHeightElevated(waistToHeightRatio)) return 'Normal';
    return 'Overweight';
  }
  if (bmi < BMI_THRESHOLDS.obeseClass2) return 'Obese (Class I)';
  if (bmi < BMI_THRESHOLDS.obeseClass3) return 'Obese (Class II)';
  return 'Obese (Class III)';
}

/**
 * Get eGFR status label.
 * KDIGO 2024 names from 60 down; Normal (≥70) and Low Normal (60-69) are the tool's own
 * (algorithm §3): Mildly to Moderately Decreased (45-59, G3a), Moderately to Severely
 * Decreased (30-44, G3b), Severely Decreased (15-29), Kidney Failure (<15).
 */
/** The eGFR word for 45 to 59 (G3a). The protein card's middle text reads it, for an exact eGFR only, so the
 *  plan never grades a limit against 60, a label line (US-07 AC26, US-12 AC20). */
export const EGFR_G3A = 'Mildly to Moderately Decreased';
export function getEgfrStatus(egfr: number): string {
  if (egfr >= EGFR_THRESHOLDS.normal) return 'Normal';
  if (egfr >= EGFR_THRESHOLDS.lowNormal) return 'Low Normal';
  if (egfr >= EGFR_THRESHOLDS.mildlyDecreased) return EGFR_G3A;
  if (egfr >= EGFR_THRESHOLDS.moderatelyDecreased) return 'Moderately to Severely Decreased';
  if (egfr >= EGFR_THRESHOLDS.severelyDecreased) return 'Severely Decreased';
  return 'Kidney Failure';
}

/**
 * Get Lp(a) status label.
 * Normal (<75 nmol/L), Borderline (75-124), Elevated (≥125).
 */
export function getLpaStatus(lpa: number): string {
  if (lpa >= LPA_THRESHOLDS.elevated) return 'Elevated';
  if (lpa >= LPA_THRESHOLDS.normal) return 'Borderline';
  return 'Normal';
}

/**
 * Get HbA1c status label. Inputs in mmol/mol (IFCC, canonical).
 * Normal (<5.7% / <38.8 mmol/mol), Prediabetic (5.7-6.4%), Diabetic (≥6.5%).
 */
export function getHba1cStatus(hba1c: number): string {
  if (hba1c >= HBA1C_THRESHOLDS.diabetes) return 'Diabetic';
  if (hba1c >= HBA1C_THRESHOLDS.prediabetes) return 'Prediabetic';
  return 'Normal';
}

/**
 * Get lipid status label from a value and its thresholds.
 * Works for ApoB (2-tier), Non-HDL, LDL, triglycerides (3-tier with veryHigh).
 * With an `optimal` line, values from it up to Borderline are "Above optimal"
 * (LDL and non-HDL carry the plan's treatment targets, US-07 AC5).
 */
export function getLipidStatus(value: number, thresholds: { optimal?: number; borderline: number; high: number; veryHigh?: number }): string {
  if (thresholds.veryHigh !== undefined && value >= thresholds.veryHigh) return 'Very High';
  if (value >= thresholds.high) return 'High';
  if (value >= thresholds.borderline) return 'Borderline';
  if (thresholds.optimal !== undefined && value >= thresholds.optimal) return 'Above optimal';
  return 'Optimal';
}

/**
 * Get protein intake rate per kg IBW based on kidney function.
 * CKD Stage 3b+ (eGFR < 45): 1.0g/kg; otherwise 1.2g/kg.
 */
export function getProteinRate(eGFR?: number): number {
  return eGFR !== undefined && eGFR < EGFR_THRESHOLDS.mildlyDecreased ? 1.0 : 1.2;
}

/**
 * The inputs whose absence silently removes plan content: the four the whole
 * plan is computed from (sex, birth year, height, weight) and the five markers
 * that each gate a group of suggestions. Creatinine is one of them: without it
 * (or a lab eGFR) there is no eGFR, and no CKD adjustment to the protein target. Naming them is
 * the difference between a thin plan and a plan the assistant knows is thin
 * (US-32; the chat reads the same list, US-15 AC31).
 */
const GATING_INPUTS = ['sex', 'birthYear', 'heightCm', 'weightKg', 'waistCm', 'systolicBp', 'hba1c', 'apoB', 'creatinine'] as const;

/** Those of them the inputs do not hold. Empty when nothing is missing. A
 *  result printed as a limit is held even when the plan cannot grade it (US-12 AC20). */
export function missingPlanInputs(inputs: Partial<HealthInputs>): Array<(typeof GATING_INPUTS)[number]> {
  // A lab eGFR stands in for creatinine (US-07 AC7).
  const present = (field: keyof HealthInputs) => (inputs[field] !== undefined && inputs[field] !== null) || !!limitOf(inputs, field);
  return GATING_INPUTS.filter((field) => !present(field) && !(field === 'creatinine' && present('labEgfr')));
}

/**
 * Main calculation function - takes all inputs and returns all results
 */
export function calculateHealthResults(inputs: SuggestionInputs, unitSystem?: UnitSystem, medications?: MedicationInputs, screenings?: ScreeningInputs, unitOverrides?: Partial<Record<MetricType, UnitSystem>>, now = new Date()): HealthResults {
  // Ideal body weight and protein target need sex: no female or male default (US-07 AC8)
  const ibw = inputs.sex ? calculateIBW(inputs.heightCm, inputs.sex) : undefined;

  const results: HealthResults = {
    heightCm: inputs.heightCm,
    ...(inputs.limits && Object.keys(inputs.limits).length ? { limits: inputs.limits } : {}),
    ...(ibw !== undefined ? { idealBodyWeight: Math.round(ibw * 10) / 10, proteinTarget: calculateProteinTarget(ibw) } : {}),
    suggestions: [],
  };

  // Calculate BMI if weight is provided
  if (inputs.weightKg) {
    const bmi = calculateBMI(inputs.weightKg, inputs.heightCm);
    results.bmi = Math.round(bmi * 10) / 10;
  }

  // Calculate waist-to-height ratio if waist is provided
  if (inputs.waistCm) {
    results.waistToHeightRatio = waistToHeightRatio(inputs.waistCm, inputs.heightCm);
  }

  // Classify BMI (accounts for WHtR reclassification of BMI 25-29.9)
  if (results.bmi !== undefined) {
    results.bmiCategory = getBMICategory(results.bmi, results.waistToHeightRatio);
  }

  // Calculate non-HDL cholesterol if both total and HDL are provided
  // Guard: HDL > total is a data-entry error — don't store a negative result
  // Kept to 4 decimal places, which only strips float noise (3.80 − 2.20 is
  // 1.5999…): the plan compares it unrounded and rounds it only to display
  // it (US-07 AC5, US-06 AC6).
  // Never from a limit (US-12 AC20): the difference of a bound is no value.
  if (inputs.totalCholesterol !== undefined && inputs.hdlC !== undefined && !limitOf(inputs, 'totalCholesterol') && !limitOf(inputs, 'hdlC')) {
    const nonHdl = inputs.totalCholesterol - inputs.hdlC;
    if (nonHdl > 0) {
      results.nonHdlCholesterol = Math.round(nonHdl * 1e4) / 1e4;
    }
  }

  // Pass through lipid values for snapshot tile cascade
  if (inputs.apoB !== undefined) {
    results.apoB = inputs.apoB;
  }
  if (inputs.ldlC !== undefined) {
    results.ldlC = inputs.ldlC;
  }
  if (inputs.lpa !== undefined) {
    results.lpa = inputs.lpa;
  }
  if (inputs.hba1c !== undefined) {
    results.hba1c = inputs.hba1c;
  }

  // Calculate age if birth year is provided (default to January if month not set)
  if (inputs.birthYear) {
    results.age = calculateAge(inputs.birthYear, inputs.birthMonth ?? 1, now);
  }
  if (knownMinorOf(inputs, now)) results.knownMinor = true;

  // US-07 AC7: the lab's printed eGFR when withLabEgfr chose it; else from creatinine + age + sex (AC8: no sex, none)
  if (inputs.labEgfr !== undefined) {
    results.eGFR = Math.round(inputs.labEgfr);
    results.eGFRFromLab = true;
  } else if (inputs.creatinine !== undefined && !limitOf(inputs, 'creatinine') && !limitOf(inputs, 'labEgfr') && results.age !== undefined && inputs.sex) {
    // Never from a creatinine printed as a limit, nor past a lab eGFR printed as one (US-12 AC20).
    // The age on the creatinine's day (today's when the day is unknown); none from a
    // creatinine taken while a known minor, the minor gate judged on its day (US-07 AC7), nor while one
    // today: on the boundary day a local day can say adult while UTC-12 still says minor.
    const day = inputs.creatinineDay;
    const minor = isKnownMinor(inputs.birthYear, inputs.birthMonth, now)
      || (!!day && isKnownMinorOnDay(inputs.birthYear, inputs.birthMonth, day));
    const age = day ? ageOnDay(inputs.birthYear!, inputs.birthMonth, day) : results.age;
    if (!minor) results.eGFR = Math.round(calculateEGFR(inputs.creatinine, age, inputs.sex));
  }

  // Adjust protein target for CKD Stage 3b+ (eGFR < 45): 1.0g/kg instead of 1.2g/kg
  if (ibw !== undefined && results.eGFR !== undefined && results.eGFR < EGFR_THRESHOLDS.mildlyDecreased) {
    results.proteinTarget = Math.round(ibw * 1.0);
  }

  // Generate personalized suggestions based on all inputs and results
  results.suggestions = generateSuggestions(inputs, results, unitSystem, medications, screenings, unitOverrides, now);

  return results;
}
