import { isBloodTestKey, labRowSlot } from './core-rows';
import { canonicalLabValue, labNameForUnit, normalizeLabUnit, resolveLabCatalogEntry } from './lab-catalog';
import type { Comparator } from './lab-limits';
import { METRIC_TO_FIELD } from './mappings';
import { isCalendarDay } from './measurement-history';
import { dayOf, latestStamp, localDay } from './merge';
import { recordSchemaVersion, type FileLabValue, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { UNIT_DEFS, type MetricType } from './units';
import { healthInputSchema } from './validation';

export interface EditContext {
  /** ISO 8601 row clock. Never rewind `meta.updatedAt` to match it. */
  now: string;
  /** Latest accepted day (`YYYY-MM-DD`). Defaults to local today.
   * Headless writers pass `latestDayOnEarth(now)` to allow users ahead of local time. */
  latestDay?: string;
}

export type EditRejectionReason =
  | 'unknown-metric'
  | 'core-metric'
  | 'invalid-value'
  | 'unknown-unit'
  | 'out-of-range'
  | 'invalid-date'
  | 'future-date'
  | 'slot-occupied'
  | 'not-found'
  | 'not-active'
  | 'value-changed';

export interface EditRejection {
  ok: false;
  reason: EditRejectionReason;
  message: string;
  /** The active row holding the slot, on `slot-occupied`. */
  existing?: FileMeasurement | FileLabValue;
  /** Which end of the plausible range a lab value exceeded. */
  bound?: 'above' | 'below';
}

function reject<R extends string = EditRejectionReason>(reason: R, message: string, existing?: FileMeasurement | FileLabValue): Omit<EditRejection, 'reason'> & { reason: R } {
  return { ok: false, reason, message, ...(existing ? { existing } : null) };
}

export function sameValue(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** A fresh UUID per row. Never reuse an id. */
export function newId(): string {
  return crypto.randomUUID();
}

/** Return only `YYYY-MM-DD` so untrusted trailing input cannot reach storage through this result. */
export function resolveRecordedAt(recordedAt: string | undefined, ctx: EditContext): string | EditRejection {
  const when = recordedAt ?? localDay(ctx.now);
  const day = dayOf(when);
  if (!/^\d{4}-\d{2}-\d{2}([T ]|$)/.test(when) || !isCalendarDay(day)) {
    return reject('invalid-date', `"${when}" is not a date`);
  }
  if (day > (ctx.latestDay ?? localDay(ctx.now))) {
    return reject('future-date', `${day} has not happened yet`);
  }
  return day;
}

export function measurementValueFault(metricType: string, value: number): EditRejection | null {
  if (!Number.isFinite(value)) return reject('invalid-value', 'A value must be a finite number');
  const shape = healthInputSchema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean; error?: { issues: Array<{ message: string }> } } }>;
  const field = METRIC_TO_FIELD[metricType];
  const parsed = shape[field].safeParse(value);
  if (parsed.success) return null;
  return reject('out-of-range', parsed.error?.issues[0]?.message ?? 'Value out of range');
}

/** A lagging writer must never rewind the merge anchor `meta.updatedAt`.
 * Skipping this on a profile write can lose the merge it just won. */
export function stampUpdatedAt(file: RoadmapFile, now: string): RoadmapFile {
  const updatedAt = latestStamp(file.meta.updatedAt, now);
  const schemaVersion = recordSchemaVersion(file);
  return updatedAt === file.meta.updatedAt && schemaVersion === file.schemaVersion
    ? file : { ...file, schemaVersion, meta: { ...file.meta, updatedAt } };
}

/** A blood test left in `measurements` keeps `m:`, apart from `core:` rows in `labValues`. */
function slotBase(row: FileMeasurement | FileLabValue): string {
  return 'metricType' in row ? `m:${row.metricType}` : labRowSlot(row);
}

export function slotOfRow(row: FileMeasurement | FileLabValue, day = dayOf(row.recordedAt ?? '')): string {
  return `${slotBase(row)}@${day}`;
}

export type LabQuantity = { name: string; value: number; unit: string; comparator?: Comparator };

/** Convert each side by its own name. BUN keeps its factor into the urea slot. */
export function sameLabQuantity(held: LabQuantity, offered: LabQuantity): boolean {
  const canonical = (q: LabQuantity) => {
    const entry = resolveLabCatalogEntry(labNameForUnit(q.name, q.unit));
    return entry ? canonicalLabValue(entry, q.value, q.unit) : { value: q.value, unit: normalizeLabUnit(q.unit) };
  };
  const a = canonical(held);
  const b = canonical(offered);
  // "G/L" is a cell count, "g/L" a mass. A limit and an exact value are different results.
  return a !== null && b !== null && a.unit === b.unit && sameValue(a.value, b.value) && held.comparator === offered.comparator;
}

export function coreUnitRefusal(metric: MetricType, unit: string): EditRejection {
  const def = UNIT_DEFS[metric];
  return reject('unknown-unit', `${metric} is measured in ${def.label.si} or ${def.label.conventional}, not "${unit}"`);
}

export type SlotKind = 'measurement' | 'lab';

export function slotKey(kind: SlotKind, metric: string, recordedAt: string): string {
  const slot = kind === 'lab' ? labRowSlot({ metricName: metric }) : isBloodTestKey(metric) ? `core:${metric}` : `m:${metric}`;
  return `${slot}@${dayOf(recordedAt)}`;
}

export { reject };
