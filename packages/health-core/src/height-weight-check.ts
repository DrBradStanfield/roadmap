import { calculateBMI } from './calc-basic';
import { inputRangeFault } from './validation';

export const CHECK_HEIGHT_WEIGHT = 'Please check your height and weight. One of them may have a typing mistake or the wrong unit.';

// Dr Brad's rule (2 January 2027): ask when the two numbers give a BMI below 10 or above 80. It reads no age.
// The words state no result. A number out of its own range has its own error instead.
export function heightWeightCheck(heightCm: number | undefined, weightKg: number | undefined): string | null {
  if (heightCm === undefined || weightKg === undefined || inputRangeFault('heightCm', heightCm) || inputRangeFault('weightKg', weightKg)) return null;
  const bmi = Math.round(calculateBMI(weightKg, heightCm) * 10) / 10; // as the plan rounds it
  return bmi < 10 || bmi > 80 ? CHECK_HEIGHT_WEIGHT : null;
}
