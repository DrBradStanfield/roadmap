import { screeningFieldName } from './file-inputs';
import { fillFields } from './merge-fields';
import { validDay } from './record-edits';
import { screeningDate } from './screening-inputs';
import type { RoadmapFile } from './roadmap-file';
import { saveRecordScreening } from './record-writes';
import { SCREENING_RULES } from './screening-rules';
import { setScreening } from './state-edits';
import { longDate } from './upload-text';
import { isScreeningEligible } from './types';
import { SCREENING_KEYS } from './upsert-schemas';

const LAST_DATE_KEYS: ReadonlySet<string> = new Set(SCREENING_KEYS.filter((k) => k.endsWith('_last_date')));
export const isScreeningDateKey = (key: string): boolean => LAST_DATE_KEYS.has(key);

export interface ScreeningPerson { age?: number; sex?: 'male' | 'female' }

/** `date` null disables the box until the user picks a document date. */
export interface ScreeningBox { type: string; key: string; date: string | null; ticked: boolean; method?: string }

export const SCREENING_BOX_TEXT = {
  lead: 'Update ',
  tail: (date: string | null): string => ` screening date${date ? ` to ${longDate(date) ?? date}` : ' (pick the document date first)'}`,
} as const;

// A month alone may date a screening. The letter's day is still the person's to pick.
export function letterDate(raw: string | null | undefined, now: string): { day: string | null; month: string | null } {
  const day = validDay(raw, { now });
  return { day, month: !day && raw && /^\d{4}-\d{2}$/.test(raw) && validDay(`${raw}-01`, { now }) ? raw : null };
}

/** Build from the upload state alone, never from the record, so the card, box and Save stay aligned. */
export interface LetterStart { title: string; day: string | null; month: string | null }
export const letterStart = (doc: { title: string; documentDate?: string | null }, now: string): LetterStart =>
  ({ title: doc.title, ...letterDate(doc.documentDate, now) });

export function screeningTypeShown(metadata: Record<string, unknown> | null | undefined, person: ScreeningPerson): string | null {
  const type = metadata?.screeningType;
  return typeof type === 'string' && isScreeningDateKey(`${type}_last_date`) && isScreeningEligible(type, person.age, person.sex) ? type : null;
}

// Dr Brad's rule: only these scan types name the test and so its method. A FIT or cervical report rarely gives a schedule.
const NAMED_METHODS: Partial<Record<string, { scan: string; method: string }>> = {
  colorectal: { scan: 'colonoscopy', method: 'colonoscopy_10yr' }, breast: { scan: 'mammogram', method: 'annual' },
  lung: { scan: 'ct', method: 'annual_ldct' }, dexa: { scan: 'dexa', method: 'dexa_scan' },
};

// Compare as text across time zones. A month alone counts as its first day.
const asDay = (date: unknown): string | null => {
  const m = typeof date === 'string' ? /^(\d{4}-\d{2})(-\d{2})?$/.exec(date) : null;
  return m ? `${m[1]}${m[2] ?? '-01'}` : null;
};
// Dr Brad's rule for uploads allows only later dates. A date the plan ignores counts as absent.
// The person can still set an earlier date by hand.
const movesForward = (file: RoadmapFile, key: string, date: string, now: string): boolean => {
  const day = asDay(date);
  const stored = (file.screenings as unknown as Record<string, unknown>)[screeningFieldName(key)];
  const held = asDay(typeof stored === 'string' ? screeningDate(stored, new Date(now)) : undefined);
  return day !== null && (held === null || day > held);
};

// Web only. Save ticked dates in the same record edit as the letters. iPhone uploads write none.
// Keep the latest date per key, regardless of order. Repeating a valid date writes nothing.
export function writeScreeningDates(file: RoadmapFile, dates: Iterable<readonly [key: string, date: string, method?: string]>, now: string): { file: RoadmapFile; written: number } {
  const latest = new Map<string, { date: string; method?: string }>();
  for (const [key, date, method] of dates) {
    if (!isScreeningDateKey(key)) continue;
    const was = latest.get(key), [day, wasDay] = [asDay(date) ?? '', asDay(was?.date) ?? ''];
    if (!was || day > wasDay) latest.set(key, { date, method });
    else if (day === wasDay) was.method ??= method;
  }
  let out = file;
  let written = 0;
  for (const [key, { date, method }] of latest) {
    if (!movesForward(out, key, date, now)) continue;
    const choice = SCREENING_RULES.find((r) => r.dateKey === key)!.choice.key;
    out = setScreening(out, key, date, now);
    if (method && !(out.screenings as unknown as Record<string, unknown>)[screeningFieldName(choice)]) out = saveRecordScreening(out, choice, method, now, fillFields);
    written++;
  }
  return { file: out, written };
}

export const screeningTickedByDefault = (person: ScreeningPerson): boolean => person.age !== undefined;

// `fixed` is undefined if unedited. Null clears even a month-only date.
// Pass undefined for `ticked` to use the default. Without age, eligibility is unknown.
export function screeningBox(
  metadata: Record<string, unknown> | null | undefined, start: LetterStart, fixed: string | null | undefined,
  ticked: boolean | undefined, person: ScreeningPerson, record: RoadmapFile, now: string,
): ScreeningBox | null {
  const type = screeningTypeShown(metadata, person);
  if (!type) return null;
  const key = `${type}_last_date`;
  const date = fixed !== undefined ? fixed : start.day ?? start.month;
  if (date !== null && !movesForward(record, key, date, now)) return null;
  const named = NAMED_METHODS[type];
  return { type, key, date, ticked: ticked ?? screeningTickedByDefault(person), ...(named && named.scan === metadata?.scanType ? { method: named.method } : {}) };
}
