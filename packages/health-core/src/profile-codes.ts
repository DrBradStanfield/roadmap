export const ALCOHOL_ANSWERS = ['none', 'drinks'] as const;
export type AlcoholAnswer = typeof ALCOHOL_ANSWERS[number];
export const isAlcoholAnswer = (v: unknown): v is AlcoholAnswer => (ALCOHOL_ANSWERS as readonly unknown[]).includes(v);

export const SEX_DB = { MALE: 1, FEMALE: 2 } as const;

// Conventional means US units.
export const UNIT_SYSTEM_DB = { SI: 1, CONVENTIONAL: 2 } as const;

// The plan treats anything else as no sex.
export const SEXES = ['male', 'female'] as const;
export function isSex(value: unknown): value is (typeof SEXES)[number] {
  return (SEXES as readonly unknown[]).includes(value);
}

export function encodeSex(sex: 'male' | 'female'): number {
  return sex === 'male' ? SEX_DB.MALE : SEX_DB.FEMALE;
}

export function decodeSex(encoded: number): 'male' | 'female' {
  return encoded === SEX_DB.MALE ? 'male' : 'female';
}

export function encodeUnitSystem(unitSystem: 'si' | 'conventional'): number {
  return unitSystem === 'si' ? UNIT_SYSTEM_DB.SI : UNIT_SYSTEM_DB.CONVENTIONAL;
}

export function decodeUnitSystem(encoded: number): 'si' | 'conventional' {
  return encoded === UNIT_SYSTEM_DB.SI ? 'si' : 'conventional';
}
