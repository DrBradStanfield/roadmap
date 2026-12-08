import type { HealthInputs, HealthResults, MedicationInputs, SuggestionInputs, ScreeningInputs } from './types';
import type { UnitSystem, MetricType } from './units';
import { EGFR_THRESHOLDS, waistToHeightRatio } from './units';
import { generateSuggestions } from './suggestions';
import { limitOf } from './lab-limits';
import { calculateAge, calculateBMI, calculateIBW, calculateProteinTarget, getBMICategory, knownMinorOf } from './calc-basic';
import { egfrResult } from './kidney';

// The light helpers live in their own files, so a caller can import one without the suggestion engine; their
// importers read them here too.
export {
  ageOnDay, birthInBounds, calculateAge, calculateBMI, calculateIBW, calculateProteinTarget, getBMICategory, isKnownMinor,
  isKnownMinorOnDay, knownMinorOf,
} from './calc-basic';
export { calculateEGFR, getEgfrStatus, getProteinRate } from './kidney';
export { getHba1cStatus, getLipidStatus, getLpaStatus } from './calc-grades';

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

  // US-07 AC7: the lab's printed eGFR or ours (kidney.ts egfrResult).
  Object.assign(results, egfrResult(inputs, results.age, now));

  // Adjust protein target for CKD Stage 3b+ (eGFR < 45): 1.0g/kg instead of 1.2g/kg
  if (ibw !== undefined && results.eGFR !== undefined && results.eGFR < EGFR_THRESHOLDS.mildlyDecreased) {
    results.proteinTarget = Math.round(ibw * 1.0);
  }

  // Generate personalized suggestions based on all inputs and results
  results.suggestions = generateSuggestions(inputs, results, unitSystem, medications, screenings, unitOverrides, now);

  return results;
}
