// The plain calculators: ideal body weight, BMI, age and the adults-only gate. Moved verbatim out of
// calculations.ts, which re-exports them, so a caller can import one without
// the suggestion engine calculations.ts pulls in.
import { validateInputValue } from './validation';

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
  return ageInMonth(birthYear, birthMonth, now.getFullYear(), now.getMonth() + 1);
}

function ageInMonth(birthYear: number, birthMonth: number, currentYear: number, currentMonth: number): number {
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
  const [year, month] = day.split('-').map(Number);
  return ageInMonth(birthYear, birthMonth ?? 1, year, month);
}

/** Read the UTC fields of this instant for the calendar at UTC-12. */
export const minorGateDate = (now: Date) => new Date(now.getTime() - 12 * 3_600_000);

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
  const behind = minorGateDate(now);
  const year = behind.getUTCFullYear();
  if (!birthMonth) return year - birthYear < 19;
  return year - birthYear - (behind.getUTCMonth() + 1 < birthMonth ? 1 : 0) < 18;
}

/** isKnownMinor judged on a YYYY-MM-DD day: noon UTC is that day at UTC-12. */
export function isKnownMinorOnDay(birthYear: number | undefined, birthMonth: number | undefined, day: string): boolean {
  return isKnownMinor(birthYear, birthMonth, new Date(`${day}T12:00:00Z`));
}

/** The birth info the plan keeps: a birth year or month outside the plan's bounds is dropped, as `computePlan` drops it. */
export const birthInBounds = (birth: { birthYear?: number; birthMonth?: number }, now?: Date) =>
  ({ birthYear: validateInputValue('birthYear', birth.birthYear, now), birthMonth: validateInputValue('birthMonth', birth.birthMonth) });

/**
 * The gate over the birth info the plan keeps (`birthInBounds`). Every surface
 * asks this one, so none calls someone a minor while the plan says unknown age.
 */
export function knownMinorOf(birth: { birthYear?: number; birthMonth?: number }, now = new Date()): boolean {
  const { birthYear, birthMonth } = birthInBounds(birth);
  return isKnownMinor(birthYear, birthMonth, now);
}
