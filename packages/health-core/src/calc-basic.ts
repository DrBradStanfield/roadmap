import { validateInputValue } from './validation';

// Peterson Formula (2016). Ideal body weight in kg.
// Target BMIs from mortality meta-analyses: males 24 (23-26), females 22 (20-23).
export function calculateIBW(heightCm: number, sex: 'male' | 'female'): number {
  const bmiTarget = sex === 'male' ? 24 : 22;
  const heightM = heightCm / 100;
  const ibw = 2.2 * bmiTarget + 3.5 * bmiTarget * (heightM - 1.5);
  return Math.max(ibw, 30);
}

// BMI in kg/m².
export function calculateBMI(weightKg: number, heightCm: number): number {
  const heightM = heightCm / 100;
  return weightKg / (heightM * heightM);
}

export function calculateAge(birthYear: number, birthMonth: number, now = new Date()): number {
  return ageInMonth(birthYear, birthMonth, now.getFullYear(), now.getMonth() + 1);
}

function ageInMonth(birthYear: number, birthMonth: number, currentYear: number | undefined, currentMonth: number | undefined): number {
  let age = Number(currentYear) - birthYear;

  if (currentMonth !== undefined && currentMonth < birthMonth) {
    age--;
  }

  return Math.max(age, 0);
}

export function ageOnDay(birthYear: number, birthMonth: number | undefined, day: string): number {
  const [year, month] = day.split('-').map(Number);
  return ageInMonth(birthYear, birthMonth ?? 1, year, month);
}

// Read the UTC fields of this instant for the calendar at UTC-12.
export const minorGateDate = (now: Date) => new Date(now.getTime() - 12 * 3_600_000);

// Use UTC-12 so no one anywhere counts as 18 early.
// For this gate alone, a missing birth month means a minor until 1 January of birthYear + 19.
export function isKnownMinor(birthYear: number | undefined, birthMonth: number | undefined, now: Date): boolean {
  if (!birthYear) return false;
  const behind = minorGateDate(now);
  const year = behind.getUTCFullYear();
  if (!birthMonth) return year - birthYear < 19;
  return year - birthYear - (behind.getUTCMonth() + 1 < birthMonth ? 1 : 0) < 18;
}

// Noon UTC is that day at UTC-12.
export function isKnownMinorOnDay(birthYear: number | undefined, birthMonth: number | undefined, day: string): boolean {
  return isKnownMinor(birthYear, birthMonth, new Date(`${day}T12:00:00Z`));
}

export const birthInBounds = (birth: { birthYear?: number | undefined; birthMonth?: number | undefined }, now?: Date) =>
  ({ birthYear: validateInputValue('birthYear', birth.birthYear, now), birthMonth: validateInputValue('birthMonth', birth.birthMonth) });

// Every surface asks this gate, so none calls someone a minor while the plan says unknown age.
export function knownMinorOf(birth: { birthYear?: number | undefined; birthMonth?: number | undefined }, now = new Date()): boolean {
  const { birthYear, birthMonth } = birthInBounds(birth, now);
  return isKnownMinor(birthYear, birthMonth, now);
}
