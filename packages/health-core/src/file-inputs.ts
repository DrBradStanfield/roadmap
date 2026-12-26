import type { ApiProfile, ApiScreening } from './mappings';
import type { FileScreenings, RoadmapProfile } from './roadmap-file';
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

// With no follow-up scheduled or completed, a follow-up date is an earlier one's only when the result was written after it.
// Otherwise a merge brought it, and it could soften the first abnormal result's urgent card.
function strayFollowupDate(s: FileScreenings, r: ScreeningRule): boolean {
  const [result, status, date] = chainKeys(r).map(screeningFieldName);
  return r.newAbnormalRestarts === 'discuss' && !!s[date] && !followupStarted(s[status]) && !fieldWrittenAfter(s, result, [date]);
}

// With no follow-up scheduled or completed, an answer that ends the last one, or starts a new one, blanks the date in the file,
// also when readers do not count it: a later answer would make it count again.
// So does an answer that would turn it into an earlier follow-up's date when it was not one.
// It takes the answer's own stamp. One more write could make an older "Not having it" count.
export function endedFollowupDate(s: FileScreenings, key: string, value: string): Partial<FileScreenings> {
  const r = SCREENING_RULES.find((x) => x.newAbnormalRestarts === 'discuss' && [x.choice.key, x.dateKey, ...chainKeys(x)].includes(key));
  if (!r) return {};
  const [result, status, date] = chainKeys(r).map(screeningFieldName);
  if (!s[date] || followupStarted(s[status])) return {};
  const stray = strayFollowupDate(s, r), month = (v: unknown) => String(v ?? '').slice(0, 7), held = s[screeningFieldName(r.dateKey!)];
  const later = (last: unknown) => month(last) > month(s[date]);
  const earlierOne = !stray && opensFollowup(r, String(s[result] ?? '')) && later(held);
  const ends = key === r.choice.key ? value === '' || value === r.notStarted
    : key === followupStatusKey(r) ? (followupStarted(value) ? earlierOne : stray)
      : key === r.dateKey ? later(value) && !earlierOne
        : key === r.result!.key && (!opensFollowup(r, value) || (later(held) && !earlierOne));
  return ends ? { [date]: null } : {};
}

// Taking an abnormal result back, or a follow-up answer that needs no month, blanks what it ends even when this device holds none,
// so the blank beats one another device gave before. It takes the answer's own stamp, as above.
export function endedFollowup(s: FileScreenings, key: string, value: string): Partial<FileScreenings> {
  const r = SCREENING_RULES.find((x) => x.newAbnormalRestarts && x.id !== 'colorectal' && chainKeys(x).includes(key));
  if (!r) return {};
  const [result, status, date] = chainKeys(r);
  const ends = key === result ? (opensFollowup(r, String(s[screeningFieldName(result)] ?? '')) && !opensFollowup(r, value) ? [status, date] : [])
    : key === status && r.newAbnormalRestarts === true && !followupStarted(value) ? [date] : [];
  return Object.fromEntries(ends.map((k) => [screeningFieldName(k), null]));
}

// Every reader of raw answers goes through here. An answer that no longer counts reads as blank; the file keeps it.
export function countedScreenings(s: FileScreenings): FileScreenings {
  const blank = SCREENING_RULES.flatMap((r) => [
    ...(s[screeningFieldName(followupStatusKey(r))] === AGREED_NOT_HAVING && !agreedAnswerCounts(s, r) ? [followupStatusKey(r)] : []),
    ...(strayFollowupDate(s, r) ? [`${r.id}_followup_date`] : []),
  ]);
  return blank.length === 0 ? s : { ...s, ...Object.fromEntries(blank.map((key) => [screeningFieldName(key), null])) };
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
