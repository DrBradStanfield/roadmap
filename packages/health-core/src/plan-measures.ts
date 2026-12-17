// The plan's simple measures: ideal body weight, the protein target with its kidney step, BMI, waist-to-height,
// age, the adults-only gate and the eGFR. Lifted from calculateHealthResults (calculations.ts), which builds its
// results on them, so the record plan (record-plan.ts) reads the same numbers without the suggestion engine.
import type { Comparator } from './lab-limits';
import { calculateAge, calculateBMI, calculateIBW, knownMinorOf } from './calc-basic';
import { egfrResult, getProteinRate } from './kidney';
import type { HealthResults, SuggestionInputs } from './types';
import { waistToHeightRatio } from './units';

export type PlanMeasures = Pick<HealthResults, 'idealBodyWeight' | 'proteinTarget' | 'bmi' | 'waistToHeightRatio' | 'age' | 'knownMinor' | 'eGFR' | 'eGFRFromLab'>;

export function planMeasures(inputs: SuggestionInputs, now: Date): PlanMeasures {
  // Ideal body weight and protein target need sex: no female or male default (US-07 AC8)
  const ibw = inputs.sex ? calculateIBW(inputs.heightCm, inputs.sex) : undefined;
  // Age if birth year is provided (default to January if month not set)
  const age = inputs.birthYear ? calculateAge(inputs.birthYear, inputs.birthMonth ?? 1, now) : undefined;
  // US-07 AC7: the lab's printed eGFR or ours (kidney.ts egfrResult).
  const egfr = egfrResult(inputs, age, now);
  return {
    // 1.2 g per kg of ideal body weight; 1.0 below an eGFR of 45 (CKD stage 3b+, getProteinRate)
    ...(ibw !== undefined ? { idealBodyWeight: Math.round(ibw * 10) / 10, proteinTarget: Math.round(ibw * getProteinRate(egfr.eGFR)) } : {}),
    ...(inputs.weightKg ? { bmi: Math.round(calculateBMI(inputs.weightKg, inputs.heightCm) * 10) / 10 } : {}),
    ...(inputs.waistCm ? { waistToHeightRatio: waistToHeightRatio(inputs.waistCm, inputs.heightCm) } : {}),
    ...(age !== undefined ? { age } : {}),
    ...(knownMinorOf(inputs, now) ? { knownMinor: true as const } : {}),
    ...egfr,
  };
}

type CholesterolReading = { value: number | undefined; comparator?: Comparator };

/** US-12 AC20. Only two exact readings give a difference. Four places strip float noise
 *  (3.80 − 2.20 is 1.5999…); the plan rounds for display only (US-07 AC5, US-06 AC6). */
export function nonHdlCholesterol(total?: CholesterolReading, hdl?: CholesterolReading): number | undefined {
  if (total?.value === undefined || hdl?.value === undefined || total.comparator || hdl.comparator) return;
  const difference = total.value - hdl.value;
  return difference > 0 ? Math.round(difference * 1e4) / 1e4 : undefined;
}
