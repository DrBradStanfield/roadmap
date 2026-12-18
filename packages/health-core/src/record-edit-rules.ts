import { isBloodTestKey, labRowSlot } from './core-rows';
import { canonicalLabValue, labNameForUnit, normalizeLabUnit, resolveLabCatalogEntry } from './lab-catalog';
import type { Comparator } from './lab-limits';
import { METRIC_TO_FIELD } from './mappings';
import { isCalendarDay } from './measurement-history';
import { dayOf, latestStamp, localDay } from './merge';
import { recordSchemaVersion, type FileLabValue, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { UNIT_DEFS, type MetricType } from './units';
import { healthInputSchema } from './validation';

/**
 * What the writer's clock means. `now` stamps the row; `latestDay` is the
 * latest calendar day this writer will accept as not-future, and defaults to
 * the writer's own LOCAL day: a screen's today (the widget, the iPhone engine,
 * US-03 AC18). A writer with no screen (the agent tools, the CLI, the hosted
 * server) passes `latestDayOnEarth(now)`, so it does not refuse the day an
 * Auckland user is living in (US-31 AC6/AC11).
 */
export interface EditContext {
  /** ISO 8601 write clock — stamped on the row AND on `meta.updatedAt`. */
  now: string;
  /** `YYYY-MM-DD`. Omit for the strict local-day check. */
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

/** A refused write. The caller decides what to do — nothing was changed. */
export interface EditRejection {
  ok: false;
  reason: EditRejectionReason;
  message: string;
  /** The active row holding the slot, on `slot-occupied`. */
  existing?: FileMeasurement | FileLabValue;
  /** The end of its plausible range a lab value passed (US-21 AC26). */
  bound?: 'above' | 'below';
}

/** A refusal; the move passes its own reasons too (`MoveRejection`). */
function reject<R extends string = EditRejectionReason>(reason: R, message: string, existing?: FileMeasurement | FileLabValue): Omit<EditRejection, 'reason'> & { reason: R } {
  return { ok: false, reason, message, ...(existing ? { existing } : null) };
}

/** Float noise from a unit conversion is not a mismatch; a wrong number is. */
export function sameValue(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** Rule 5 — a fresh UUID per row, always. Shared with state-edits.ts. */
export function newId(): string {
  return crypto.randomUUID();
}

/**
 * Rule 9 — a clinical date that exists and has not happened yet, reduced to
 * the calendar day the slot is keyed on (the same shape a lab import writes).
 * How far "yet" reaches is the caller's to state: `EditContext.latestDay`.
 * Storing the day, not the caller's string, is what makes what is echoed back
 * and what lands on disk the same thing: `2026-02-30` rolls forward to March
 * in `Date`, and `'2026-08-14 <script>…'` would otherwise be stored whole.
 */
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

/** Rule 8's refusal without the number, for a bulk refusal (US-35 AC17) and a device import (device-import.ts). */
export function measurementValueFault(metricType: string, value: number): EditRejection | null {
  if (!Number.isFinite(value)) return reject('invalid-value', 'A value must be a finite number');
  const shape = healthInputSchema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean; error?: { issues: Array<{ message: string }> } } }>;
  const field = METRIC_TO_FIELD[metricType];
  const parsed = shape[field].safeParse(value);
  if (parsed.success) return null;
  return reject('out-of-range', parsed.error?.issues[0]?.message ?? 'Value out of range');
}

/**
 * Rule 6 on its own, for a write that is not a row: `meta.updatedAt` moved to
 * the write clock, FORWARD only. `update_profile` (mcp-tools.ts) writes the
 * profile object rather than an array, and `migrate.ts` rewinds mutable
 * `updatedAt` stamps newer than the file's last-write anchor. A profile write
 * that skipped it would lose the merge it just won.
 */
export function stampUpdatedAt(file: RoadmapFile, now: string): RoadmapFile {
  const updatedAt = latestStamp(file.meta.updatedAt, now);
  // Every edit passes here, so the first core row lifts the copy to 3 before any save (US-66 AC15).
  const schemaVersion = recordSchemaVersion(file);
  return updatedAt === file.meta.updatedAt && schemaVersion === file.schemaVersion
    ? file : { ...file, schemaVersion, meta: { ...file.meta, updatedAt } };
}

/** A row's slot without its day. A blood test left in `measurements` (unreadable, US-66 AC2) keeps `m:`, apart from the core rows. */
function slotBase(row: FileMeasurement | FileLabValue): string {
  return 'metricType' in row ? `m:${row.metricType}` : labRowSlot(row);
}

export function slotOfRow(row: FileMeasurement | FileLabValue, day = dayOf(row.recordedAt ?? '')): string {
  return `${slotBase(row)}@${day}`;
}

/** One lab reading: the name it was filed or printed under, the number, and its unit. */
export type LabQuantity = { name: string; value: number; unit: string; comparator?: Comparator };

/**
 * Is a held lab row the same result as an offered one (US-35 AC6)? The record
 * holds a catalogued test in its SI unit (rule 8); a report prints its own. So
 * 50 nmol/L held and 50 ng/mL offered are different results. Each side converts
 * by its own name (BUN keeps its factor into the urea slot), and a unit the
 * catalogue refuses is never the same. An uncatalogued test compares its number
 * and unit as written, spelling folded. The website review table and the
 * connector both ask this, so they cannot disagree about "already recorded".
 */
export function sameLabQuantity(held: LabQuantity, offered: LabQuantity): boolean {
  const canonical = (q: LabQuantity) => {
    const entry = resolveLabCatalogEntry(labNameForUnit(q.name, q.unit)); // a count's name in % is its share (US-21 AC28)
    return entry ? canonicalLabValue(entry, q.value, q.unit) : { value: q.value, unit: normalizeLabUnit(q.unit) };
  };
  const a = canonical(held);
  const b = canonical(offered);
  // Case matters: "G/L" is a cell count, "g/L" a mass. A limit and an exact
  // value of one number are two results (US-12 AC20).
  return a !== null && b !== null && a.unit === b.unit && sameValue(a.value, b.value) && held.comparator === offered.comparator;
}

/** A core metric's unit refusal: what it is measured in, and the spelling that is not. */
export function coreUnitRefusal(metric: MetricType, unit: string): EditRejection {
  const def = UNIT_DEFS[metric];
  return reject('unknown-unit', `${metric} is measured in ${def.label.si} or ${def.label.conventional}, not "${unit}"`);
}

export type SlotKind = 'measurement' | 'lab';

/**
 * Rule 3's slot, spelled once: a vital on a calendar day (`m:`), a core blood
 * test on one (`core:`, the merge's own key, US-66 AC1), or a lab catalogue
 * key on one (`lab:`), so "Gamma GT" and `ggt` are one slot. A blood test
 * asked as a measurement is its core slot. Every writer that asks "is this
 * slot taken" builds this key.
 */
export function slotKey(kind: SlotKind, metric: string, recordedAt: string): string {
  const slot = kind === 'lab' ? labRowSlot({ metricName: metric }) : isBloodTestKey(metric) ? `core:${metric}` : `m:${metric}`;
  return `${slot}@${dayOf(recordedAt)}`;
}

export { reject };
