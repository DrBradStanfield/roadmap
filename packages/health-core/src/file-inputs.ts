import type { ApiProfile, ApiScreening } from './mappings';
import type { FileScreenings, RoadmapFile, RoadmapProfile } from './roadmap-file';
import type { ScreeningInputs } from './types';
import { encodeSex, encodeUnitSystem, isSex } from './profile-codes';
import { SCREENING_KEYS } from './upsert-schemas';
import { fieldWrittenAfter } from './merge-fields';
import { AGREED_NOT_HAVING, SCREENING_RULES, chainKeys, followupStarted, followupStatusKey, opensFollowup, type ScreeningRule } from './screening-rules';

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

// The answer is about one dated test, so it must be written strictly after that test's result, last date and method.
// An older app keeps the word beside a newer test. Its write outranks the answer.
// A write's counter passes every one its copy holds, so an equal or higher one is a test the answer never saw.
export function agreedAnswerCounts(s: FileScreenings, r: ScreeningRule): boolean {
  if (!r.result || !r.dateKey) return false;
  const status = screeningFieldName(followupStatusKey(r));
  const test = [r.result.key, r.dateKey, r.choice.key].map(screeningFieldName);
  const counter = (field: string) => s.fieldStamps?.[field]?.lamport ?? 0;
  return s[status] === AGREED_NOT_HAVING && !!s[screeningFieldName(r.dateKey)] && fieldWrittenAfter(s, status, test) && test.every((f) => counter(f) < counter(status));
}

// Only `recordScreeningTest` saves a new result together with the earlier follow-up's month, after it has proved a separate, later test.
// Any later write to the result, the date or the method parts them. `history` shows that the earlier abnormal test still stands.
function repeatProven(s: FileScreenings, r: ScreeningRule, history?: RoadmapFile['screeningHistory']): boolean {
  const [result, , date] = chainKeys(r).map(screeningFieldName), [a, b] = [result, date].map((f) => s.fieldStamps?.[f]);
  return !!a && !!b && a.lamport === b.lamport && a.updatedAt === b.updatedAt && fieldWrittenAfter(s, result, [r.dateKey!, r.choice.key].map(screeningFieldName))
    && (!history || history.some((t) => t.screening === r.id && t.status === 'active' && opensFollowup(r, t.result ?? '') && t.date <= String(s[date])));
}

// Taking an abnormal result back, or a follow-up answer that needs no month, blanks what it ends even when this device holds none,
// so the blank beats one another device gave before. A new cervical follow-up never takes over an earlier one's month.
// The blanks take the answer's own stamp: one more write could make an older "Not having it" count.
export function endedFollowup(s: FileScreenings, key: string, value: string): Partial<FileScreenings> {
  const r = SCREENING_RULES.find((x) => x.newAbnormalRestarts && x.id !== 'colorectal' && chainKeys(x).includes(key));
  if (!r) return {};
  const [result, status, date] = chainKeys(r), held = (k: string) => s[screeningFieldName(k)];
  const newOne = r.newAbnormalRestarts === true ? !followupStarted(value) : !!held(date) && !followupStarted(held(status)) && followupStarted(value);
  const ends = key === result ? (opensFollowup(r, String(held(result) ?? '')) && !opensFollowup(r, value) ? [status, date] : [])
    : key === status && newOne ? [date] : [];
  return Object.fromEntries(ends.map((k) => [screeningFieldName(k), null]));
}

// Every reader of raw answers goes through here. An answer that no longer counts reads as blank; the file keeps it.
export function countedScreenings(s: FileScreenings, history?: RoadmapFile['screeningHistory']): FileScreenings {
  const blank = SCREENING_RULES.flatMap((r) => [
    ...(s[screeningFieldName(followupStatusKey(r))] === AGREED_NOT_HAVING && !agreedAnswerCounts(s, r) ? [followupStatusKey(r)] : []),
    ...(r.newAbnormalRestarts === 'discuss' && !followupStarted(s[screeningFieldName(followupStatusKey(r))]) && !repeatProven(s, r, history) ? [`${r.id}_followup_date`] : []),
  ]);
  return blank.length === 0 ? s : { ...s, ...Object.fromEntries(blank.map((key) => [screeningFieldName(key), null])) };
}

export function fileScreeningRows(stored: FileScreenings, history?: RoadmapFile['screeningHistory']): ApiScreening[] {
  const s = countedScreenings(stored, history);
  const rows: ApiScreening[] = [];
  for (const key of SCREENING_KEYS) {
    const v = (s as unknown as Record<string, unknown>)[screeningFieldName(key)];
    if (v !== undefined && v !== null && v !== '') {
      rows.push({ id: key, screeningKey: key, value: String(v), updatedAt: s.updatedAt });
    }
  }
  return rows;
}
