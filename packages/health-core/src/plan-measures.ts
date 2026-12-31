import type { Comparator } from './lab-limits';
import { ageOnDay, isKnownMinor, calculateAge, calculateBMI, calculateIBW, knownMinorOf } from './calc-basic';
import { egfrResult, getProteinRate } from './kidney';
import type { HealthResults, SuggestionInputs } from './types';
import { waistToHeightRatio } from './units';

// Ideal body weight is in kg. Protein rates are grams per kg of ideal body weight.
// getProteinRate uses 1.2, or 1.0 below an eGFR of 45.
export type PlanMeasures = Pick<HealthResults, 'idealBodyWeight' | 'proteinTarget' | 'bmi' | 'waistToHeightRatio' | 'age' | 'knownMinor' | 'eGFR' | 'eGFRFromLab'>;

export function planAge(inputs: Pick<SuggestionInputs, 'birthYear' | 'birthMonth'>, now: Date, ageDay?: string): number | undefined {
  return !inputs.birthYear ? undefined : ageDay ? ageOnDay(inputs.birthYear, inputs.birthMonth, ageDay)
    : calculateAge(inputs.birthYear, inputs.birthMonth ?? 1, now);
}

export function planMeasures(inputs: SuggestionInputs, now: Date, ageDay?: string): PlanMeasures {
  // Never default sex for ideal body weight or the protein target.
  const ibw = inputs.sex ? calculateIBW(inputs.heightCm, inputs.sex) : undefined;
  const age = planAge(inputs, now, ageDay);
  // When ageDay is supplied, caller must already have checked birth fields against now.
  const minor = ageDay ? isKnownMinor(inputs.birthYear, inputs.birthMonth, now) : knownMinorOf(inputs, now);
  const egfr = egfrResult(inputs, age, now);
  return {
    ...(ibw !== undefined ? { idealBodyWeight: Math.round(ibw * 10) / 10, proteinTarget: Math.round(ibw * getProteinRate(egfr.eGFR)) } : {}),
    ...(inputs.weightKg ? { bmi: Math.round(calculateBMI(inputs.weightKg, inputs.heightCm) * 10) / 10 } : {}),
    ...(inputs.waistCm ? { waistToHeightRatio: waistToHeightRatio(inputs.waistCm, inputs.heightCm) } : {}),
    ...(age !== undefined ? { age } : {}),
    ...(minor ? { knownMinor: true as const } : {}),
    ...egfr,
  };
}

type CholesterolReading = { value: number | undefined; comparator?: Comparator };

// Only two exact readings give a difference. Keep display rounding out of the calculation.
export function nonHdlCholesterol(total?: CholesterolReading, hdl?: CholesterolReading): number | undefined {
  if (total?.value === undefined || hdl?.value === undefined || total.comparator || hdl.comparator) return;
  const difference = total.value - hdl.value;
  return difference > 0 ? Math.round(difference * 1e4) / 1e4 : undefined;
}
