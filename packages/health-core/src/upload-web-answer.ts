import * as z from './zod';
import type { UnifiedExtractionResult, UnreadLabValue } from './lab-extraction';
import { stoolTests, unreadValue, type StoolTest } from './lab-extraction-parse';
import { readStoolTest, type StoolReading } from './stool-test';
import { ADDITIONAL, count, REFUSED, UPLOAD_EXTRACTION, VALUE } from './upload-schema';

// A word this build does not know asks for a check. An unknown comparator still refuses the row: its limit would be saved as the result.
const confidence = z.catch(VALUE.shape.confidence, 'low');
const bound = z.catch(ADDITIONAL.shape.referenceLow, null);
// The website never reads displaySystem.
const CORE_ROW = z.object({ ...VALUE.shape, confidence, displaySystem: z.catch(VALUE.shape.displaySystem, 'si'), unitGuessed: z.catch(VALUE.shape.unitGuessed, true) });
const LAB_ROW = z.object({ ...ADDITIONAL.shape, confidence: z.optional(confidence), referenceLow: bound, referenceHigh: bound });

// Null means missing, except a value's own day: without it the value would be saved on the report's day. An empty limit sign has no sign to lose, and nothing saves a summary.
const missing = (key: string, v: unknown) => key !== 'recordedAt' && (v === null || (key === 'unitGuessed' && v === false) || (key === 'comparator' && v === '') || (key === 'summary' && typeof v !== 'string'));
const filled = (blank: object, x: unknown): Record<string, unknown> | null =>
  (typeof x === 'object' && x && !Array.isArray(x) ? { ...blank, ...Object.fromEntries(Object.entries(x).filter(([key, v]) => !missing(key, v))) } : null);

const isPositive = (read: StoolReading) => read.kind === 'clear' && read.result === 'abnormal';
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** A stool row the schema refuses. A positive stays positive. `previous: null` reads as unclear. A row is `negative` only where each cell it rests on is text. A mark for `previous` that is not a boolean means previous on a negative; any other row is hidden only by `true` or by another row that is `shown` as positive. */
function stoolRow(raw: unknown, alone: boolean, shown: boolean): StoolTest {
  const r = Object(raw) as Record<string, unknown>;
  const row = { name: text(r.name), result: text(r.result), unit: text(r.unit), flag: [r.flag].flat(Infinity).map(text).filter(Boolean).join(), range: typeof r.range === 'number' ? String(r.range) : text(r.range), day: text(r.day), symptoms: typeof r.symptoms === 'string' ? text(r.symptoms) : r.symptoms ? 'yes' : '' };
  const read = readStoolTest([{ ...row, previous: false }]);
  const readable = [r.name, r.result, r.unit, r.flag].every((v) => typeof v === 'string') && (typeof r.range === 'string' || !/\d/.test(row.result));
  const negative = readable && read.kind === 'clear' && read.result === 'normal';
  if (r.previous) return { ...row, previous: r.previous === true || (negative ? !alone : shown) || null };
  return { ...row, previous: (isPositive(read) && typeof r.result === 'string' && r.previous !== null) || (negative && r.previous === false) ? false : null };
}

/** The website's check. Null refuses the file. The schema drops the whole stool list for one bad row, so that list is read row by row. */
export function webExtraction(raw: unknown): UnifiedExtractionResult | null {
  const read = UPLOAD_EXTRACTION.safeParse(raw).data ?? readByRow(raw);
  const rows = read && !read.stoolTests && (raw as { stoolTests?: unknown }).stoolTests;
  if (!rows) return read;
  const list = (shown: boolean) => [rows].flat().flatMap((row, _i, all) => stoolTests.parse([row]) ?? [stoolRow(row, all.length === 1, shown)]);
  // Two current positives read as unclear, which has no line outside 35 to 75.
  return { ...read, stoolTests: list(isPositive(readStoolTest(list(true)))) };
}

/** An older answer's missing fields are filled, and a row that cannot be read counts as dropped. */
function readByRow(raw: unknown): UnifiedExtractionResult | null {
  const x = filled({ reportDate: null, document: null, additionalValues: [] }, raw);
  if (!x) return null;
  const unread: UnreadLabValue[] = [];
  const readable = (row: z.ZodMiniType, blank: object, rows: unknown) => (!Array.isArray(rows) ? rows : rows.flatMap((r: unknown) => {
    const read = row.safeParse(filled(blank, r));
    if (!read.success) unread.push(unreadValue(r));
    return read.success ? [read.data] : [];
  }));
  return UPLOAD_EXTRACTION.safeParse({
    ...x,
    values: readable(CORE_ROW, { displayUnit: '' }, x.values),
    additionalValues: readable(LAB_ROW, { unit: '' }, x.additionalValues),
    refusedValues: readable(REFUSED, { unit: '', reason: '' }, x.refusedValues),
    unrecognized: Array.isArray(x.unrecognized) ? x.unrecognized.filter((v) => typeof v === 'string') : [],
    document: x.classification === 'lab_report' ? null : filled({ classification: x.classification, title: '', documentDate: null, contentMarkdown: '', metadata: {} }, x.document),
    unreadValues: [...(Array.isArray(x.unreadValues) ? x.unreadValues.map(unreadValue) : []), ...unread],
    droppedValueCount: (count.safeParse(typeof x.droppedValueCount === 'object' ? 0 : Number(x.droppedValueCount)).data ?? 0) + unread.length,
  }).data ?? null;
}
