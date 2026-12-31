import type { HealthResults, SuggestionInputs } from './types';
import { CREATININE_FACTOR, EGFR_THRESHOLDS } from './units';
import { limitOf } from './lab-limits';
import { ageOnDay, isKnownMinor, isKnownMinorOnDay } from './calc-basic';

/** CKD-EPI 2021 (race-free) eGFR in mL/min/1.73m² from creatinine in µmol/L. */
export function calculateEGFR(creatinineUmolL: number, age: number, sex: 'male' | 'female'): number {
  const cr = creatinineUmolL / CREATININE_FACTOR; // mg/dL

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

/** The 60 cutoff changes only the label. A lab limit never picks 'reduced'. */
export function getProteinKidneyStatus(eGFR: number | undefined, fromLimit: boolean): 'standard' | 'reduced' | 'low' {
  if (eGFR === undefined) return 'standard';
  if (eGFR < EGFR_THRESHOLDS.mildlyDecreased) return 'low';
  return eGFR < EGFR_THRESHOLDS.lowNormal && !fromLimit ? 'reduced' : 'standard';
}

/** Dr Brad’s daily protein target is 1.0 g/kg IBW below eGFR 45, otherwise 1.2 g/kg IBW. */
export function getProteinRate(eGFR?: number): number {
  return eGFR !== undefined && eGFR < EGFR_THRESHOLDS.mildlyDecreased ? 1.0 : 1.2;
}

/** Never calculate eGFR from creatinine if either result was printed as a limit. */
export function egfrResult(inputs: Partial<SuggestionInputs>, ageToday: number | undefined, now: Date): Pick<HealthResults, 'eGFR' | 'eGFRFromLab'> {
  const results: Pick<HealthResults, 'eGFR' | 'eGFRFromLab'> = {};
  if (inputs.labEgfr !== undefined) {
    results.eGFR = Math.round(inputs.labEgfr);
    results.eGFRFromLab = true;
  } else if (inputs.creatinine !== undefined && !limitOf(inputs, 'creatinine') && !limitOf(inputs, 'labEgfr') && ageToday !== undefined && inputs.sex) {
    // Check both days. A local date can say adult while UTC-12 still says minor.
    const day = inputs.creatinineDay;
    const minor = isKnownMinor(inputs.birthYear, inputs.birthMonth, now)
      || (!!day && isKnownMinorOnDay(inputs.birthYear, inputs.birthMonth, day));
    const age = day ? ageOnDay(inputs.birthYear!, inputs.birthMonth, day) : ageToday;
    if (!minor) results.eGFR = Math.round(calculateEGFR(inputs.creatinine, age, inputs.sex));
  }
  return results;
}
