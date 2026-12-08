// The plain calculators: ideal body weight, protein target, BMI and its
// category, age and the adults-only gate. Moved verbatim out of
// calculations.ts, which re-exports them, so a caller can import one without
// the suggestion engine calculations.ts pulls in.
import { isWaistToHeightElevated } from './units';
import { validateInputValue } from './validation';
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
