// The kidney step: the eGFR calculator, the protein rate it sets, and the
// plan's choice between the lab's printed eGFR and ours. The first two moved
// verbatim out of calculations.ts, which re-exports them; egfrResult is
// calculateHealthResults's eGFR lines, lifted unchanged. getProteinKidneyStatus picks
// the protein card's text by the threshold constants. The eGFR status words live
// in calc-grades.ts, so a caller of the kidney step carries no grade.
import type { HealthResults, SuggestionInputs } from './types';
import { CREATININE_FACTOR, EGFR_THRESHOLDS } from './units';
import { limitOf } from './lab-limits';
import { ageOnDay, isKnownMinor, isKnownMinorOnDay } from './calc-basic';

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
 * The protein card's kidney text (proteinText): 'low' below 45, where the target drops to 1.0 g per kg; 'reduced'
 * for an exact eGFR of 45 to 59, the same target with the kidney caution; else 'standard'. The 60 line is a label
 * line, so an eGFR read from a lab limit never picks 'reduced' (US-07 AC26, US-12 AC20). Kept as a backstop: no
 * limit reaches 45 to 59 today, since a deciding limit's representative (limitRepresentative) is the midpoint to the
 * field's bound, 122.5 or more for "> 45" and up, under 45 for "< 45" and down.
 */
export function getProteinKidneyStatus(eGFR: number | undefined, fromLimit: boolean): 'standard' | 'reduced' | 'low' {
  if (eGFR === undefined) return 'standard';
  if (eGFR < EGFR_THRESHOLDS.mildlyDecreased) return 'low';
  return eGFR < EGFR_THRESHOLDS.lowNormal && !fromLimit ? 'reduced' : 'standard';
}

/**
 * Get protein intake rate per kg IBW based on kidney function.
 * CKD Stage 3b+ (eGFR < 45): 1.0g/kg; otherwise 1.2g/kg.
 */
export function getProteinRate(eGFR?: number): number {
  return eGFR !== undefined && eGFR < EGFR_THRESHOLDS.mildlyDecreased ? 1.0 : 1.2;
}

/** The plan's eGFR from `inputs`, with `ageToday` the plan's age today (calculateHealthResults's lines, lifted). */
export function egfrResult(inputs: SuggestionInputs, ageToday: number | undefined, now: Date): Pick<HealthResults, 'eGFR' | 'eGFRFromLab'> {
  const results: Pick<HealthResults, 'eGFR' | 'eGFRFromLab'> = {};
  // US-07 AC7: the lab's printed eGFR when withLabEgfr chose it; else from creatinine + age + sex (AC8: no sex, none)
  if (inputs.labEgfr !== undefined) {
    results.eGFR = Math.round(inputs.labEgfr);
    results.eGFRFromLab = true;
  } else if (inputs.creatinine !== undefined && !limitOf(inputs, 'creatinine') && !limitOf(inputs, 'labEgfr') && ageToday !== undefined && inputs.sex) {
    // Never from a creatinine printed as a limit, nor past a lab eGFR printed as one (US-12 AC20).
    // The age on the creatinine's day (today's when the day is unknown); none from a
    // creatinine taken while a known minor, the minor gate judged on its day (US-07 AC7), nor while one
    // today: on the boundary day a local day can say adult while UTC-12 still says minor.
    const day = inputs.creatinineDay;
    const minor = isKnownMinor(inputs.birthYear, inputs.birthMonth, now)
      || (!!day && isKnownMinorOnDay(inputs.birthYear, inputs.birthMonth, day));
    const age = day ? ageOnDay(inputs.birthYear!, inputs.birthMonth, day) : ageToday;
    if (!minor) results.eGFR = Math.round(calculateEGFR(inputs.creatinine, age, inputs.sex));
  }
  return results;
}
