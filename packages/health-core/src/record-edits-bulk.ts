import { coreStored, createCoreRow, isActive, isBloodTestKey } from './blood-tests';
import { bulkRowTarget, outcomeLog, type BulkRowOutcome } from './bulk-row-target';
import { canonicalLabRow, canonicalLabValue, type CountFault, foldName, labCountFault, type LabCatalogEntry, LAB_PLAUSIBLE_RANGES,
  labPlausibleBound, labUnitRefusal, normalizeLabUnit, resolveLabCatalogEntry, type StoredLabRow } from './lab-catalog';
import { labNumberText } from './lab-series';
import { slotKeeps } from './merge-rows';
import { comparatorOf, type Comparator } from './lab-limits';
import { canWriteDay, isClinicalDay } from './measurement-history';
import { dayOf } from './merge';
import { OTHER_HALF, pressureDayFaults, saveOtherHalfAgain } from './pressure-halves';
import type { MEASUREMENT_REFUSAL_REASONS } from './product-events';
import { coreUnitRefusal, measurementValueFault, newId, reject, slotKey, slotOfRow, stampUpdatedAt, type EditRejection } from './record-edit-rules';
import { UNIT_DEFS, type MetricType } from './units';
import { createLabValue, createMeasurement, type FileLabValue, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { type MeasurementSource, METRIC_TYPES } from './validation';

// Plausible ranges use the stored SI unit.
export function labPlausibleFault(entry: LabCatalogEntry, typed: number, unit: string): { message: string; bound: 'above' | 'below' } | null {
  const fault = labPlausibleBound(entry, typed, unit);
  if (!fault) return null;
  const range = LAB_PLAUSIBLE_RANGES[entry.key];
  const converted = canonicalLabValue(entry, typed, unit);
  if (!converted || !range) throw new Error('Lab range fault needs bounds and a conversion');
  const typedUnit = normalizeLabUnit(unit);
  const conversion = typedUnit.toLowerCase() === entry.unit.toLowerCase() ? '' : `${labNumberText(typed)} ${typedUnit} is ${labNumberText(converted.value)} ${entry.unit}. `;
  return { message: `${conversion}${entry.label} ${fault} ${labNumberText(fault === 'below' ? range.min : range.max)} ${entry.unit} is almost certainly a typing or unit mistake: check the number and its unit`, bound: fault };
}

// All writers must use the same conversion factor or the lab result is wrong.
// An unknown test has no SI definition. Refusing it would throw the value away.
export function toStoredLab(
  entry: LabCatalogEntry | undefined, value: number, unit: string,
  referenceLow?: number | null, referenceHigh?: number | null,
): StoredLabRow | (EditRejection & { fault?: CountFault }) {
  const bounds = { referenceLow: referenceLow ?? null, referenceHigh: referenceHigh ?? null };
  if (!entry) return { value, unit, ...bounds };
  const canonical = canonicalLabRow(entry, { value, unit, ...bounds });
  if (!canonical) {
    const fault = labCountFault(entry, { value, unit, ...bounds });
    return { ...reject('unknown-unit', labUnitRefusal(entry, unit, fault)), ...(fault ? { fault } : null) };
  }
  const implausible = labPlausibleFault(entry, value, unit);
  if (implausible) return { ...reject('invalid-value', implausible.message), fault: 'implausible', bound: implausible.bound };
  return canonical.stored;
}

// A missing status means active. A slot holding two must keep the same row as merge.
export function slotIndex(file: RoadmapFile): Map<string, FileMeasurement | FileLabValue> {
  const index = new Map<string, FileMeasurement | FileLabValue>();
  const keeps = slotKeeps(file.measurements);
  for (const row of [...file.measurements, ...file.labValues]) if (isActive(row)) index.set(slotOfRow(row), keeps(index.get(slotOfRow(row)), row));
  return index;
}


// Core values are already SI. A lab row carries the unit the report printed.
// `correctsId` means the reviewer chose Replace. The date is the day they confirmed.
export type BulkRow =
  | { kind: 'measurement'; metricType: string; value: number; recordedAt: string; source: MeasurementSource; correctsId?: string; comparator?: Comparator }
  | {
      kind: 'lab'; metricName: string; value: number; unit: string; referenceLow?: number | null; referenceHigh?: number | null;
      recordedAt: string; source: MeasurementSource; correctsId?: string; comparator?: Comparator;
    };

// Only the assistant's `message` may name an implausible value.
// The person's line names the bound, never the value.
export interface LabUnitRefusal {
  key: string;
  unit: string;
  message: string;
  // Set when the test takes the unit spelling but refuses the number.
  fault?: CountFault;
  // The end of the plausible range passed, without the value.
  bound?: 'above' | 'below';
}

export interface MeasurementRefusal {
  // Zero-based index in the submitted batch.
  index: number;
  metricType: string;
  reason: (typeof MEASUREMENT_REFUSAL_REASONS)[number];
  message: string;
  // Name the missed bound without the value. Absent for inverted blood pressure.
  bound?: 'above' | 'below';
}

export interface BulkAppendResult {
  file: RoadmapFile;
  saved: Array<FileMeasurement | FileLabValue>;
  // Includes occupied slots and stale correction ids.
  skippedDuplicates: number;
  // The caller must show these refusals so no value is silently dropped.
  // Count one `lab_unit_refused` event per spelling refusal only.
  refused: LabUnitRefusal[];
  measurementRefusals: MeasurementRefusal[];
  futureRows: ReadonlySet<number>; // Indices of rows refused for their day.
  outcomes: BulkRowOutcome[]; // Indexed by submitted row.
}

// Skip stale correction ids. Never append them, even if the slot is empty.
// Two active rows in one slot must not exist.
export function bulkAppendValues(file: RoadmapFile, rows: BulkRow[], now: string): BulkAppendResult {
  // The reader drops invalid days. Save readback would miss the row and every later save would fail.
  if (!rows.every((r) => isClinicalDay(r.recordedAt))) throw new Error('bulkAppendValues: every recordedAt must start with a real calendar day (YYYY-MM-DD)');
  const measurements = [...file.measurements];
  const labValues = [...file.labValues];
  const saved: Array<FileMeasurement | FileLabValue> = [];
  let skippedDuplicates = 0;
  const futureRows = new Set<number>();
  const held = slotIndex(file);
  const taken = new Set(held.keys());
  // A `correctsId` from the other list must never match a row at the same position.
  const atMeasurement = new Map(measurements.map((m, i) => [m.id, i]));
  const atLab = new Map(labValues.map((l, i) => [l.id, i]));

  const refused: BulkAppendResult['refused'] = [];
  const measurementRefusals: MeasurementRefusal[] = [];
  const pressure = pressureDayFaults(rows, (metric, day) => held.get(slotKey('measurement', metric, day)), (metric, value) => !measurementValueFault(metric, value));
  const { outcomes, settle } = outcomeLog(() => ({ saved: saved.length, skipped: skippedDuplicates }));

  for (const [index, input] of rows.entries()) {
    // A refused row must never invalidate the active row it was going to replace.
    let makeRow: (recordedAt: string, correctsId: string | null) => FileMeasurement | FileLabValue;
    if (index > 0) settle();
    if (!input.correctsId && !canWriteDay(dayOf(input.recordedAt), now)) { futureRows.add(index); continue; } // A correction keeps its day.
    const { named, asLab, metric, slot: slotKind } = bulkRowTarget(input);
    if (input.kind === 'lab' && asLab) {
      const entry = resolveLabCatalogEntry(metric);
      const stored = toStoredLab(entry, input.value, input.unit, input.referenceLow, input.referenceHigh);
      if ('ok' in stored) {
        refused.push({ key: entry?.key ?? foldName(metric), unit: input.unit, message: stored.message, ...(stored.fault ? { fault: stored.fault } : null), ...(stored.bound ? { bound: stored.bound } : null) });
        continue;
      }
      makeRow = (recordedAt, correctsId) => createLabValue({
        id: newId(), metricName: metric, ...stored,
        recordedAt, createdAt: now, source: input.source, correctsId, ...comparatorOf(input),
      });
    } else {
      const core = input.kind === 'lab' ? coreStored(named!, input.value, input.unit, input.referenceLow, input.referenceHigh) : null;
      if (input.kind === 'lab' && !core) {
        refused.push({ key: metric, unit: input.unit, message: coreUnitRefusal(named!, input.unit).message });
        continue;
      }
      const value = core?.value ?? input.value;
      if (!(METRIC_TYPES as readonly string[]).includes(metric)) {
        measurementRefusals.push({ index, metricType: metric, reason: 'unknown-metric', message: 'Unknown core metric' });
        continue;
      }
      const invalid = measurementValueFault(metric, value);
      if (invalid) {
        measurementRefusals.push(Number.isFinite(value)
          ? { index, metricType: metric, reason: 'out-of-range', message: invalid.message, bound: value > UNIT_DEFS[metric as MetricType].validationRange.si.max ? 'above' : 'below' }
          : { index, metricType: metric, reason: 'invalid-value', message: invalid.message });
        continue;
      }
      const pair = OTHER_HALF.has(metric) ? pressure.get(dayOf(input.recordedAt)) : undefined;
      if (pair) {
        measurementRefusals.push({ index, metricType: metric, reason: pair.reason, message: pair.message });
        continue;
      }
      makeRow = (recordedAt, correctsId) => (isBloodTestKey(metric)
        ? createCoreRow({ id: newId(), metric, value, ...(core ? { referenceLow: core.referenceLow, referenceHigh: core.referenceHigh } : null), recordedAt, createdAt: now, source: input.source, correctsId, ...comparatorOf(input) })
        : createMeasurement({ id: newId(), metricType: metric, value, recordedAt, createdAt: now, source: input.source, correctsId, ...comparatorOf(input) }));
    }
    const slot = slotKey(slotKind, metric, input.recordedAt);
    const inLabs = asLab || isBloodTestKey(metric);
    const list: Array<FileMeasurement | FileLabValue> = inLabs ? labValues : measurements;
    if (input.correctsId) {
      const index = (inLabs ? atLab : atMeasurement).get(input.correctsId);
      const old = index === undefined ? undefined : list[index];
      if (!old || !isActive(old) || slotOfRow(old) !== slot) { skippedDuplicates++; continue; }
      list[index!] = { ...old, status: 'entered-in-error' };
      const row = makeRow(old.recordedAt, old.id);
      list.push(row);
      saved.push(row);
      continue;
    }
    if (taken.has(slot)) { skippedDuplicates++; continue; }
    taken.add(slot);
    const row = makeRow(input.recordedAt, null);
    list.push(row);
    saved.push(row);
  }
  if (rows.length) settle();
  const whole = saved.reduce((all, row) => ('metricType' in row && row.correctsId ? saveOtherHalfAgain(all, row) : all), measurements);
  const next = saved.length ? stampUpdatedAt({ ...file, measurements: whole, labValues }, now) : file;
  return { file: next, saved, skippedDuplicates, refused, measurementRefusals, futureRows, outcomes };
}
