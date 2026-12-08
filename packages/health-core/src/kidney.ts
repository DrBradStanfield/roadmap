// The kidney step: the eGFR calculator, its status words, the protein rate it
// sets, and the plan's choice between the lab's printed eGFR and ours. The
// first three moved verbatim out of calculations.ts, which re-exports them;
// egfrResult is calculateHealthResults's eGFR lines, lifted unchanged.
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
