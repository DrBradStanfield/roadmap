import type { ApiProfile, ApiScreening } from './mappings';
import type { FileScreenings, RoadmapProfile } from './roadmap-file';
import type { ScreeningInputs } from './types';
import { encodeSex, encodeUnitSystem, isSex } from './profile-codes';
import { SCREENING_KEYS } from './upsert-schemas';

export function screeningFieldName(key: string): keyof ScreeningInputs {
  return key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()) as keyof ScreeningInputs;
}

// Names are never stored in the file.
export function fileProfileToApi(p: RoadmapProfile): ApiProfile {
  return {
    // encodeSex would read anything other than male or female as female.
    sex: isSex(p.sex) ? encodeSex(p.sex) : null,
    birthYear: p.birthYear ?? null,
    birthMonth: p.birthMonth ?? null,
    unitSystem: p.unitSystem ? encodeUnitSystem(p.unitSystem) : null,
    firstName: null,
    lastName: null,
    height: p.heightCm ?? null,
    alcohol: p.alcohol ?? null,
  };
}

export function fileScreeningRows(s: FileScreenings): ApiScreening[] {
  const rows: ApiScreening[] = [];
  for (const key of SCREENING_KEYS) {
    const v = (s as unknown as Record<string, unknown>)[screeningFieldName(key)];
    if (v !== undefined && v !== null && v !== '') {
      rows.push({ id: key, screeningKey: key, value: String(v), updatedAt: s.updatedAt });
    }
  }
  return rows;
}
