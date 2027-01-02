import { labRowKey } from './distinct-lab-rows';
import { OTHER_HALF } from './pressure-halves';
import { pressureMates } from './pressure-readings';
import * as z from './zod';
import { type MetricType } from './units';
import { reportedToCanonical } from './units-reported';
import { foldName, labNameForUnit, normalizeLabUnit } from './lab-catalog';
import { cutText } from './chat-history';
import { parseLocalisedNumber } from './parseNumber';
import { isCalendarDay } from './measurement-history';
import { COMPARATORS, comparatorOf, limitAtItsBound, recoveredConfidence, withPrintedLimit } from './lab-limits';
import { type AdditionalLabValue, DOCUMENT_CLASSIFICATIONS, type DocumentPromptMode, type PageContent, type RefusedLabValue, UNDATED_PREVIOUS, type UnifiedExtractionResult, type UnreadLabValue } from './lab-extraction-contract';
import { cleanedCreatinineUnit, creatinineRefusal, isUrineOrRatioUnit, readPrintedUnit, resolveCoreMetricName, resolveLabValues, resolveName, SALIVA_MARKER, URINE_MARKER, VALID_METRICS, VALUE_FLAG } from './lab-extraction-units';
import { fileNameLine } from './lab-extraction-files';

const NUMBER_TOKEN = /^\s*([+-]?[\d.,]+)/;

// The model sometimes returns strings. Refuse ambiguous numbers.
// US thousands and a European decimal can read 1000x apart.
function readModelNumber(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const s = v.replace(/−/g, '-');
  const m = NUMBER_TOKEN.exec(s);
  const rest = s.slice(m?.[0].length).replace(/\s\([^()x×*^]*\)\s*$/u, '');
  if (!m?.[1] || /\p{N}/u.test(rest)) return null;
  return parseLocalisedNumber(m[1]) ?? null;
}

// Keep one pattern for the count guard and JSON quoting.
const DOT_THOUSANDS = String.raw`[1-9]\d{0,2}\.\d{3}`;
const DOT_THOUSANDS_TOKEN = new RegExp(`^[+-]?${DOT_THOUSANDS}$`);

const COUNT_STRING = new RegExp(String.raw`^\s*[+-]?[\d.,]+\s*(?:${VALUE_FLAG})?\s*$`, 'i');

// Refuse ambiguous counts and bounds, including hidden multipliers.
// A range scaled with the count can pass the guard and store the wrong value.
function refusedCountRow(row: unknown): boolean {
  const { value, unit, referenceLow, referenceHigh } = (row ?? {}) as Record<string, unknown>;
  if (typeof unit !== 'string') return false;
  const folded = normalizeLabUnit(unit);
  return (/(?:^|\/)\s*(?:[µμu]l|mcl|mm[3³])\s*$|cumm/i.test(unit) || /(?:^|\/)\s*µl\s*$/i.test(folded))
    && !/×10|10[\^*eE⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(folded) && !/(?:^|[\s(])(?:k|m|thou|thousand|tsd|tys|mio|mln|mil|million)\s*\//i.test(unit)
    && [value, referenceLow, referenceHigh].some(v => typeof v === 'string'
      && (!COUNT_STRING.test(v) || readModelNumber(v) === null || DOT_THOUSANDS_TOKEN.test(NUMBER_TOKEN.exec(v)?.[1] ?? '')));
}

const labValue = z.pipe(z.transform(readModelNumber), z.number());
const labDay = z.pipe(z.transform((d: unknown) => {
  if (d === undefined || d === null) return undefined;
  // Never move an invalid date to the primary column.
  if (typeof d !== 'string') return 'unusable';
  return toDay(d) || undefined;
}), z.optional(z.string()));

function toDay(text: string): string {
  const trimmed = text.trim();
  return /^\d{4}-\d{2}-\d{2}[T ]/.test(trimmed) ? trimmed.slice(0, 10) : trimmed;
}
const labBound = z.optional(z.pipe(z.transform(readModelNumber), z.nullable(z.number())));
// Without these bounds one call can write megabytes into a record read back whole.
export const MAX_NAME_LENGTH = 120;
const printedNameField = z.optional(z.pipe(z.unknown(), z.transform(n => {
  const line = typeof n === 'string' ? fileNameLine(n.replace(/\s+/g, ' ')).trim() : '';
  return line ? cutText(line, MAX_NAME_LENGTH) : undefined;
})));

// Only the printed value sets the comparator. Never trust the model's field.
const labComparator = z.optional(z.enum(COMPARATORS));

const coreValueRow = z.object({
  metric: z.string(),
  value: labValue,
  comparator: labComparator,
  // Null, missing or blank means no unit printed.
  unit: z.pipe(z.nullish(z.string()), z.transform(u => u?.trim() ?? '')),
  confidence: z.enum(['high', 'medium', 'low']),
  question: z.optional(z.pipe(z.nullish(z.string()), z.transform(q => q ?? undefined))),
  recordedAt: labDay,
  printedMonth: z.optional(z.pipe(z.unknown(), z.transform(m => (typeof m === 'string' ? m.trim() : undefined)))),
  printedName: printedNameField,
});

const additionalValueRow = z.object({
  name: z.string().check(z.trim(), z.minLength(1)),
  value: labValue,
  comparator: labComparator,
  unit: z.pipe(z.nullish(z.string()), z.transform(u => u?.trim() ?? '')),
  referenceLow: labBound,
  referenceHigh: labBound,
  recordedAt: labDay,
  printedMonth: z.optional(z.pipe(z.unknown(), z.transform(m => (typeof m === 'string' ? m.trim() : undefined)))),
  printedName: printedNameField,
});

const cell = z.string().check(z.trim());
const maybeCell = z.pipe(z.nullish(cell), z.transform(text => text ?? ''));
const stoolRow = z.object({
  name: cell.check(z.minLength(1)), result: maybeCell, unit: maybeCell, flag: maybeCell, range: maybeCell,
  day: maybeCell, symptoms: maybeCell, previous: z.nullable(z.boolean()),
});
export type StoolTest = z.output<typeof stoolRow>;
/** All or nothing: a dropped positive beside a kept negative would read as normal. */
export const stoolTests = z.optional(z.pipe(z.unknown(), z.transform(raw => z.array(stoolRow).safeParse(raw).data)));

const unifiedResultSchema = z.object({
  classification: z.enum(DOCUMENT_CLASSIFICATIONS),
  stoolTests,
  reportDate: z.nullable(z.string()),
  values: z._default(z.array(z.unknown()), []),
  additionalValues: z._default(z.array(z.unknown()), []),
  unrecognized: z.optional(z.array(z.string())),
  document: z._default(z.nullable(z.object({
    title: z.string(),
    documentDate: z.nullable(z.string()),
    contentMarkdown: z._default(z.string(), ''),
    summary: z.optional(z.string()),
    metadata: z._default(z.record(z.string(), z.unknown()), {}),
  })), null),
});

// Keep an unnamed row's day so it leaves the count with its column.
export function unreadValue(row: unknown): UnreadLabValue {
  const { metric, name, recordedAt } = (row ?? {}) as Record<string, unknown>;
  const test = typeof metric === 'string' ? metric.trim() : typeof name === 'string' ? name.trim() : '';
  const day = labDay.safeParse(recordedAt);
  return {
    name: cutText(test, 80),
    reason: 'unreadable',
    ...(day.success && day.data ? { recordedAt: day.data } : null),
  };
}

function readableRows<T extends z.ZodMiniType<object>>(schema: T, rows: unknown[], unread: UnreadLabValue[]): Array<z.output<T>> {
  return rows.flatMap(raw => {
    const row = withPrintedLimit(raw);
    const r = schema.safeParse(row);
    if (r.success && !refusedCountRow(row)) return [Object.assign(r.data, recoveredConfidence(raw, r.data))];
    unread.push(unreadValue(raw));
    return [];
  });
}

export function parseUnifiedResult(raw: unknown) {
  const parsed = unifiedResultSchema.parse(raw);
  const unreadValues: UnreadLabValue[] = [];
  const values = readableRows(coreValueRow, parsed.values, unreadValues);
  const additionalValues = readableRows(additionalValueRow, parsed.additionalValues, unreadValues);
  const droppedValueCount = parsed.values.length + parsed.additionalValues.length - values.length - additionalValues.length;
  return { ...parsed, values, additionalValues, droppedValueCount, unreadValues };
}

const BARE_DOT_THOUSANDS = new RegExp(String.raw`([{,]\s*"(?:value|referenceLow|referenceHigh)"\s*:\s*)(-?${DOT_THOUSANDS})(?=\s*[,}\]])`, 'g');

// JSON parsing turns 250.000 platelets per µL into 250.
// Keep the trailing zeros so the count guard can refuse it.
export function parseExtractionJson(text: string): unknown {
  return JSON.parse(extractJsonObject(text).replace(BARE_DOT_THOUSANDS, '$1"$2"'));
}

// Never promote creatinine by name alone. Urine creatinine also prints in mg/dL,
// and serum creatinine drives eGFR.
const PROMOTABLE = new Set<string>(VALID_METRICS.filter(m => m !== 'creatinine'));

export function toUnifiedResult(parsed: ReturnType<typeof parseUnifiedResult>, mode: DocumentPromptMode): UnifiedExtractionResult {
  const isLab = parsed.classification === 'lab_report';
  // The plan ignores core tests stored as lab rows. Keep the row if promotion is unsafe, and never
  // substitute the report date for an invalid previous date.
  const reportDay = parsed.reportDate === null ? null : toDay(parsed.reportDate);
  // Drop an invalid printed month without dropping the undated value.
  const realMonth = (m?: string | null): m is string => !!m && /^\d{4}-\d{2}$/.test(m) && isCalendarDay(`${m}-01`);
  const reportMonth = reportDay && isCalendarDay(reportDay) ? reportDay.slice(0, 7) : realMonth(reportDay) ? reportDay : null;
  const printedMonth = (m?: string) => realMonth(m) && !(reportMonth && m > reportMonth) ? m : undefined;
  const ownDay = <T extends { recordedAt?: string | undefined; printedMonth?: string | undefined }>(row: T): T[] => {
    const v = { ...row, printedMonth: row.recordedAt === UNDATED_PREVIOUS ? printedMonth(row.printedMonth) : undefined };
    return !v.recordedAt ? [v]
      : v.recordedAt === UNDATED_PREVIOUS ? (mode === 'full' ? [v] : [])
      : v.recordedAt === reportDay ? [{ ...v, recordedAt: undefined }]
        : reportDay && isCalendarDay(reportDay) && isCalendarDay(v.recordedAt) && v.recordedAt < reportDay ? [v] : [];
  };
  // In full mode, never guess or save creatinine with a blank or unknown unit.
  // A urine ratio guessed as mg/dL can give a low eGFR.
  const refusedValues: RefusedLabValue[] = [];
  // The connector infers blank or unknown units unless they indicate urine or a ratio.
  const creatinineUnitRefused = (v: { value: number; unit: string }) =>
    !readPrintedUnit('creatinine', v.value, v.unit) && !(mode === 'metadata' && !isUrineOrRatioUnit(v.unit));
  const refusesCreatinine = (v: { value: number; unit: string; recordedAt?: string | undefined; printedMonth?: string | undefined }) => {
    if (!creatinineUnitRefused(v)) return false;
    refusedValues.push({
      metric: 'creatinine', value: v.value, unit: v.unit, reason: creatinineRefusal(v.unit),
      ...(v.recordedAt ? { recordedAt: v.recordedAt } : null), ...(v.printedMonth ? { printedMonth: v.printedMonth } : null),
    });
    return true;
  };
  // Convert mmol/L exactly. A guess could read a urine ACR of 3.2 as mg/dL.
  const exactMmol = <T extends { metric: string; value: number; unit: string }>(v: T): T =>
    mode === 'metadata' && v.metric === 'creatinine' && /^mmol\/l$/i.test(cleanedCreatinineUnit(v.unit).replace(/\s+/g, ''))
      ? { ...v, value: Math.round(v.value * 1e6) / 1e3, unit: 'µmol/L' } : v;
  // Keep the name that specifies urine or saliva. Never file urine as serum creatinine.
  // A printed "Cr" may mean chromium and must never override the model.
  const printedOf = (v: { printedName?: string | undefined }) => (mode === 'full' ? v.printedName : undefined);
  const saysSpecimen = (name: string) => URINE_MARKER.test(foldName(name)) || SALIVA_MARKER.test(foldName(name));
  const intoCreatinine = (name: string) => resolveCoreMetricName(name) === 'creatinine';
  const printedSerum = (printed?: string) => !!printed && foldName(printed) !== 'cr' && intoCreatinine(printed) && !saysSpecimen(printed);
  const filingName = (model: string, printed: string): string =>
    foldName(printed) === 'cr' ? model
      : saysSpecimen(model) && !saysSpecimen(printed) ? model
        : saysSpecimen(printed) && !saysSpecimen(model) ? printed
          : resolveName(printed) ? printed : model;
  // A printed name must never displace a row that kept its own core metric that day.
  const reportDayOf = (d?: string) => (!d || d === reportDay ? '' : d);
  const blank: typeof parsed.values = [];
  // Blood pressures pair by their place in the list, so a repeated number leaves only with its other half.
  const readings = <T extends { recordedAt?: string | undefined }>(rows: T[], nameOf: (row: T) => string): T[] => {
    if (mode !== 'full') return rows;
    const halves = rows.map(v => ({ metric: resolveCoreMetricName(nameOf(v)) ?? '', column: reportDayOf(v.recordedAt), list: 'one' }));
    const mates = pressureMates(halves);
    const seen = new Set<string>();
    return rows.filter((v, i) => {
      const mate = mates[i]!;
      const key = labRowKey(v) + (typeof mate === 'number' ? labRowKey(rows[mate]!) : mate === 'unknown' && OTHER_HALF.has(halves[i]!.metric) ? i : '');
      return !seen.has(key) && !!seen.add(key);
    });
  };
  const planned = readings(parsed.values, v => v.metric).flatMap(v => {
    const printedName = printedOf(v);
    const coreKey = VALID_METRICS.includes(v.metric as MetricType);
    if (!printedName && coreKey) return [{ v, printedName, name: v.metric, to: v.metric, lab: false }];
    const model = v.metric.trim();
    const name = (printedName ? filingName(model, printedName) : model) || printedName;
    if (!name) { blank.push(v); return []; }
    const filed = resolveName(name);
    const core = filed?.kind === 'core' && VALID_METRICS.includes(filed.metric) ? filed.metric : null;
    return core && (core !== 'creatinine' || (name === printedName && printedSerum(printedName))) ? [{ v, printedName, name, to: core, lab: false }]
      : [{ v, printedName, name, to: name, lab: name !== v.metric || !coreKey }];
  });
  const unread = [...parsed.unreadValues, ...blank.map(unreadValue)];
  const unreadValues = isLab ? unread.flatMap(ownDay).map(({ name, reason, recordedAt }) => ({ name, reason, ...(recordedAt ? { recordedAt } : null) })) : [];
  const held = new Set(planned.filter(p => !p.lab && p.to === p.v.metric && !(p.to === 'creatinine' && creatinineUnitRefused(p.v))).map(p => `${p.to}@${reportDayOf(p.v.recordedAt)}`));
  const coreIn: typeof parsed.values = [];
  type LabIn = (typeof parsed.additionalValues)[number] & Pick<AdditionalLabValue, 'confidence' | 'question'>;
  const labIn: LabIn[] = [];
  for (const { v, printedName, name, to, lab } of planned) {
    const isHeld = held.has(`${to}@${reportDayOf(v.recordedAt)}`);
    const coreKey = VALID_METRICS.includes(v.metric as MetricType);
    // A blood pressure named in words keeps its place among the values.
    if (lab || (isHeld && !coreKey && !(mode === 'full' && OTHER_HALF.has(to)))) {
      labIn.push({ name, value: v.value, unit: v.unit, referenceLow: null, referenceHigh: null, recordedAt: v.recordedAt, printedMonth: v.printedMonth, printedName, ...comparatorOf(v), confidence: v.confidence, ...(v.question ? { question: v.question } : null) });
    } else if (to === v.metric || (isHeld && coreKey)) {
      coreIn.push({ ...v, printedName });
    } else {
      if (!(to === 'creatinine' && creatinineUnitRefused(v))) held.add(`${to}@${reportDayOf(v.recordedAt)}`);
      coreIn.push({ ...v, metric: to, printedName });
    }
  }
  for (const v of readings(parsed.additionalValues, v => v.name)) {
    const printedName = printedOf(v);
    labIn.push(printedName ? { ...v, name: filingName(v.name, printedName), printedName } : { ...v, printedName });
  }
  const coreRows = isLab ? coreIn.flatMap(ownDay).filter(v => v.metric !== 'creatinine' || !refusesCreatinine(v)).map(exactMmol) : [];
  const slot = (metric: string, day?: string) => `${metric}@${day ?? ''}`;
  const taken = new Set(coreRows.map(v => slot(v.metric, v.recordedAt)));
  const additionalValues: LabIn[] = [];
  for (const v of isLab ? labIn.flatMap(ownDay) : []) {
    const metric = resolveCoreMetricName(v.name);
    const free = !!metric && !taken.has(slot(metric, v.recordedAt));
    const promote = () => {
      taken.add(slot(metric!, v.recordedAt));
      coreRows.push({ metric: metric!, value: v.value, unit: v.unit, confidence: v.confidence ?? 'high', question: v.question, recordedAt: v.recordedAt, printedMonth: v.printedMonth, printedName: v.printedName, ...comparatorOf(v) });
    };
    const printed = printedOf(v);
    const serumByPrint = metric === 'creatinine' && printedSerum(printed);
    if (free && serumByPrint) {
      if (!refusesCreatinine(v)) promote();
    } else if (free && PROMOTABLE.has(metric!) && reportedToCanonical(metric!, v.value, v.unit)) {
      promote();
    } else if (metric !== 'creatinine' || foldName(v.name) === 'cr' || !refusesCreatinine(v)) {
      additionalValues.push({ ...v, name: labNameForUnit(v.name, v.unit), ...limitAtItsBound(v) });
    }
  }
  return {
    classification: parsed.classification,
    ...(isLab && mode === 'full' && parsed.stoolTests?.length ? { stoolTests: parsed.stoolTests } : null),
    reportDate: parsed.reportDate,
    values: isLab ? resolveLabValues(coreRows) : [],
    additionalValues,
    unrecognized: parsed.unrecognized || [],
    document: parsed.document ? {
      classification: parsed.classification,
      title: parsed.document.title,
      documentDate: parsed.document.documentDate,
      contentMarkdown: parsed.document.contentMarkdown,
      ...(parsed.document.summary !== undefined ? { summary: parsed.document.summary } : null),
      metadata: parsed.document.metadata as Record<string, unknown>,
    } : null,
    droppedValueCount: isLab ? parsed.droppedValueCount + blank.length - (unread.length - unreadValues.length) : 0,
    ...(unreadValues.length ? { unreadValues } : null),
    ...(refusedValues.length ? { refusedValues } : null),
  };
}

export function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
  }
  return trimmed;
}

// Some models append explanations even when asked for "JSON only".
export function extractJsonObject(text: string): string {
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first === -1 || last <= first) return text;
  return text.slice(first, last + 1);
}

export function pagesToContentBlocks(pages: PageContent[]): Array<Record<string, unknown>> {
  const content: Array<Record<string, unknown>> = [];
  for (const page of pages) {
    if (page.type === 'text') {
      content.push({ type: 'text', text: page.content });
    } else if (page.type === 'pdf') {
      content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: page.content } });
    } else {
      content.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: page.mimeType || 'image/jpeg',
          data: page.content,
        },
      });
    }
  }
  return content;
}

