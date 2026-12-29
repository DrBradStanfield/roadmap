import type { ApiProfile, ApiScreening } from './mappings';
import type { FileScreenings, RoadmapProfile } from './roadmap-file';
import type { ScreeningInputs } from './types';
import { encodeSex, encodeUnitSystem, isSex } from './profile-codes';
import { SCREENING_KEYS } from './upsert-schemas';
import { fieldWrittenAfter } from './merge-fields';
import { AGREED_NOT_HAVING, SCREENING_RULES, followupStatusKey, type ScreeningRule } from './screening-rules';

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

const testFields = (r: ScreeningRule) => [r.result!.key, r.dateKey!, r.choice.key].map(screeningFieldName);

// The fields of the test that "Not having it" is given for. `stampFields` counts from them.
export function answerAbout(key: string, value: string): string[] | undefined {
  const r = value === AGREED_NOT_HAVING ? SCREENING_RULES.find((x) => followupStatusKey(x) === key) : undefined;
  return r?.result && r.dateKey ? testFields(r) : undefined;
}

// The answer is about one dated test, so it must be written strictly after that test's result, last date and method.
// An older app keeps the word beside a newer test. Its write outranks the answer.
// The answer's counter is one above its own test's, so an equal or higher one is a test it was not given for.
export function agreedAnswerCounts(s: FileScreenings, r: ScreeningRule): boolean {
  if (!r.result || !r.dateKey) return false;
  const status = screeningFieldName(followupStatusKey(r));
  const test = testFields(r);
  const counter = (field: string) => s.fieldStamps?.[field]?.lamport ?? 0;
  return s[status] === AGREED_NOT_HAVING && !!s[screeningFieldName(r.dateKey)] && fieldWrittenAfter(s, status, test) && test.every((f) => counter(f) < counter(status));
}

// Every reader of raw answers goes through here. An answer that no longer counts reads as blank; the file keeps it.
export function countedScreenings(s: FileScreenings): FileScreenings {
  const blank = SCREENING_RULES.filter((r) => s[screeningFieldName(followupStatusKey(r))] === AGREED_NOT_HAVING && !agreedAnswerCounts(s, r));
  return blank.length === 0 ? s : { ...s, ...Object.fromEntries(blank.map((r) => [screeningFieldName(followupStatusKey(r)), null])) };
}

export function fileScreeningRows(stored: FileScreenings): ApiScreening[] {
  const s = countedScreenings(stored);
  const rows: ApiScreening[] = [];
  for (const key of SCREENING_KEYS) {
    const v = (s as unknown as Record<string, unknown>)[screeningFieldName(key)];
    if (v !== undefined && v !== null && v !== '') {
      rows.push({ id: key, screeningKey: key, value: String(v), updatedAt: s.updatedAt });
    }
  }
  return rows;
}
