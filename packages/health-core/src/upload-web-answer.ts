import * as z from './zod';
import type { UnifiedExtractionResult, UnreadLabValue } from './lab-extraction';
import { unreadValue } from './lab-extraction-parse';
import { ADDITIONAL, count, REFUSED, UPLOAD_EXTRACTION, VALUE } from './upload-schema';

// A word this build does not know asks for a check. An unknown comparator still refuses the row: its limit would be saved as the result.
const confidence = z.catch(VALUE.shape.confidence, 'low');
const bound = z.catch(ADDITIONAL.shape.referenceLow, null);
// The website never reads displaySystem.
const CORE_ROW = z.object({ ...VALUE.shape, confidence, displaySystem: z.catch(VALUE.shape.displaySystem, 'si'), unitGuessed: z.catch(VALUE.shape.unitGuessed, true) });
const LAB_ROW = z.object({ ...ADDITIONAL.shape, confidence: z.optional(confidence), referenceLow: bound, referenceHigh: bound });

// Null means missing, except a value's own day: without it the value would be saved on the report's day.
const filled = (blank: object, x: unknown): Record<string, unknown> | null =>
  (typeof x === 'object' && x && !Array.isArray(x) ? { ...blank, ...Object.fromEntries(Object.entries(x).filter(([key, v]) => (v !== null && v !== false) || key === 'recordedAt')) } : null);

/** The website's check. An older answer's missing fields are filled, and a row that cannot be read counts as dropped. Null refuses the file. */
export function webExtraction(raw: unknown): UnifiedExtractionResult | null {
  const checked = UPLOAD_EXTRACTION.safeParse(raw);
  if (checked.success) return checked.data;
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
    unrecognized: [],
    document: x.classification === 'lab_report' ? null : filled({ classification: x.classification, title: '', documentDate: null, contentMarkdown: '', metadata: {} }, x.document),
    unreadValues: [...(Array.isArray(x.unreadValues) ? x.unreadValues.map(unreadValue) : []), ...unread],
    droppedValueCount: (count.safeParse(Number(x.droppedValueCount)).data ?? 0) + unread.length,
  }).data ?? null;
}
