// The alcohol answers and the sex and unit-system codes: plain values with no screening table behind them. Moved
// verbatim out of types.ts, which re-exports them.

/** US-60: the two answers to "Do you drink alcohol?". */
export const ALCOHOL_ANSWERS = ['none', 'drinks'] as const;
export type AlcoholAnswer = typeof ALCOHOL_ANSWERS[number];
export const isAlcoholAnswer = (v: unknown): v is AlcoholAnswer => (ALCOHOL_ANSWERS as readonly unknown[]).includes(v);

/**
 * Database encoding for sex field (profiles table).
 * 1 = male, 2 = female
 */
export const SEX_DB = { MALE: 1, FEMALE: 2 } as const;

/**
 * Database encoding for unit_system field (profiles table).
 * 1 = SI, 2 = conventional (US)
 */
export const UNIT_SYSTEM_DB = { SI: 1, CONVENTIONAL: 2 } as const;

/** The two sexes the plan reads (US-07 AC8): anything else is no sex. */
export const SEXES = ['male', 'female'] as const;
export function isSex(value: unknown): value is (typeof SEXES)[number] {
  return (SEXES as readonly unknown[]).includes(value);
}

/** Encode sex string to database integer */
export function encodeSex(sex: 'male' | 'female'): number {
  return sex === 'male' ? SEX_DB.MALE : SEX_DB.FEMALE;
}

/** Decode database integer to sex string */
export function decodeSex(encoded: number): 'male' | 'female' {
  return encoded === SEX_DB.MALE ? 'male' : 'female';
}

/** Encode unit system string to database integer */
export function encodeUnitSystem(unitSystem: 'si' | 'conventional'): number {
  return unitSystem === 'si' ? UNIT_SYSTEM_DB.SI : UNIT_SYSTEM_DB.CONVENTIONAL;
}

/** Decode database integer to unit system string */
export function decodeUnitSystem(encoded: number): 'si' | 'conventional' {
  return encoded === UNIT_SYSTEM_DB.SI ? 'si' : 'conventional';
}
