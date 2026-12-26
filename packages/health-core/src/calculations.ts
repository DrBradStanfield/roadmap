import type { HealthInputs, HealthResults, MedicationInputs, SuggestionInputs, ScreeningInputs } from './types';
import type { UnitSystem, MetricType } from './units';
import { generateSuggestions } from './suggestions';
import { limitOf } from './lab-limits';
import { getBMICategory } from './calc-grades';
import { lipidReadings, panelNonHdl } from './lipid-readings';
import type { MeasurementHistoryMap } from './measurement-history';
import { planMeasures } from './plan-measures';

export {
  ageOnDay, birthInBounds, calculateAge, calculateBMI, calculateIBW, isKnownMinor,
  isKnownMinorOnDay, knownMinorOf,
} from './calc-basic';
export { calculateEGFR, getProteinRate } from './kidney';
export { getBMICategory, getEgfrStatus, getHba1cStatus, getLipidStatus, getLpaStatus } from './calc-grades';

// Missing inputs silently remove plan content. The chat reads the same list.
// Without creatinine or a lab eGFR there is no CKD adjustment to the protein target.
const GATING_INPUTS = ['sex', 'birthYear', 'heightCm', 'weightKg', 'waistCm', 'systolicBp', 'hba1c', 'apoB', 'creatinine'] as const;

export function missingPlanInputs(inputs: Partial<HealthInputs>): Array<(typeof GATING_INPUTS)[number]> {
  // A result printed as a limit counts as present even when the plan cannot grade it.
  const present = (field: keyof HealthInputs) => (inputs[field] !== undefined && inputs[field] !== null) || !!limitOf(inputs, field);
  return GATING_INPUTS.filter((field) => !present(field) && !(field === 'creatinine' && present('labEgfr')));
}

export function calculateHealthResults(inputs: SuggestionInputs, unitSystem?: UnitSystem, medications?: MedicationInputs, screenings?: ScreeningInputs, unitOverrides?: Partial<Record<MetricType, UnitSystem>>, now = new Date(), run?: { ageDay?: string; statedAge?: boolean; lipidHistory?: MeasurementHistoryMap }): HealthResults {
  const results: HealthResults = {
    heightCm: inputs.heightCm,
    ...(inputs.limits && Object.keys(inputs.limits).length ? { limits: inputs.limits } : {}),
    ...planMeasures(inputs, now, run?.ageDay),
    suggestions: [],
  };

  // Waist-to-height ratio can reclassify a BMI of 25 to 29.9.
  if (results.bmi !== undefined) {
    results.bmiCategory = getBMICategory(results.bmi, results.waistToHeightRatio);
  }

  const { nonHdl, newerLdl } = run?.lipidHistory
    ? lipidReadings(inputs, run.lipidHistory) : { nonHdl: panelNonHdl(inputs), newerLdl: false };
  if (nonHdl !== undefined) results.nonHdlCholesterol = nonHdl;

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

  // For a synthetic birth, screeningAge must read the computed age too. Keep due dates on the real instant.
  const forSuggestions = run?.statedAge ? { ...inputs, birthYear: undefined } : inputs;
  results.suggestions = generateSuggestions(forSuggestions, results, unitSystem, medications, screenings, unitOverrides, now, newerLdl);

  return results;
}
