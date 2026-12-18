import type { HealthInputs, HealthResults, MedicationInputs, SuggestionInputs, ScreeningInputs } from './types';
import type { UnitSystem, MetricType } from './units';
import { generateSuggestions } from './suggestions';
import { limitOf } from './lab-limits';
import { getBMICategory } from './calc-grades';
import { nonHdlCholesterol, planMeasures } from './plan-measures';

// The light helpers live in their own files, so a caller can import one without the suggestion engine; their
// importers read them here too.
export {
  ageOnDay, birthInBounds, calculateAge, calculateBMI, calculateIBW, isKnownMinor,
  isKnownMinorOnDay, knownMinorOf,
} from './calc-basic';
export { calculateEGFR, getProteinRate } from './kidney';
export { getBMICategory, getEgfrStatus, getHba1cStatus, getLipidStatus, getLpaStatus } from './calc-grades';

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
export function calculateHealthResults(inputs: SuggestionInputs, unitSystem?: UnitSystem, medications?: MedicationInputs, screenings?: ScreeningInputs, unitOverrides?: Partial<Record<MetricType, UnitSystem>>, now = new Date(), run?: { ageDay?: string; statedAge?: boolean }): HealthResults {
  // The simple measures, the protein target's kidney step among them (plan-measures.ts).
  const results: HealthResults = {
    heightCm: inputs.heightCm,
    ...(inputs.limits && Object.keys(inputs.limits).length ? { limits: inputs.limits } : {}),
    ...planMeasures(inputs, now, run?.ageDay),
    suggestions: [],
  };

  // Classify BMI (accounts for WHtR reclassification of BMI 25-29.9)
  if (results.bmi !== undefined) {
    results.bmiCategory = getBMICategory(results.bmi, results.waistToHeightRatio);
  }

  const nonHdl = nonHdlCholesterol(
    { value: inputs.totalCholesterol, comparator: limitOf(inputs, 'totalCholesterol')?.comparator },
    { value: inputs.hdlC, comparator: limitOf(inputs, 'hdlC')?.comparator },
  );
  if (nonHdl !== undefined) results.nonHdlCholesterol = nonHdl;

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

  // Generate personalized suggestions based on all inputs and results
  // For a synthetic birth, screeningAge must read the computed age too. Keep due dates on the real instant.
  const forSuggestions = run?.statedAge ? { ...inputs, birthYear: undefined } : inputs;
  results.suggestions = generateSuggestions(forSuggestions, results, unitSystem, medications, screenings, unitOverrides, now);

  return results;
}
