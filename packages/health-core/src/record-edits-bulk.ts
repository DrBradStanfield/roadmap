import { coreStored, createCoreRow, isActive, isBloodTestKey } from './blood-tests';
import { bulkRowTarget, outcomeLog, type BulkRowOutcome } from './bulk-row-target';
import { canonicalLabRow, canonicalLabValue, type CountFault, foldName, labCountFault, type LabCatalogEntry, LAB_PLAUSIBLE_RANGES,
  labPlausibleBound, labUnitRefusal, normalizeLabUnit, resolveLabCatalogEntry, type StoredLabRow } from './lab-catalog';
import { labNumberText } from './lab-series';
import { slotKeeps } from './merge-rows';
import { comparatorOf, type Comparator } from './lab-limits';
import { canWriteDay, isClinicalDay } from './measurement-history';
import { dayOf } from './merge';
import { OTHER_HALF, pressureDayFaults } from './pressure-halves';
import type { MEASUREMENT_REFUSAL_REASONS } from './product-events';
import { coreUnitRefusal, measurementValueFault, newId, reject, slotKey, slotOfRow, stampUpdatedAt, type EditRejection } from './record-edit-rules';
import { UNIT_DEFS, type MetricType } from './units';
import { createLabValue, createMeasurement, type FileLabValue, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { type MeasurementSource, METRIC_TYPES } from './validation';

/** Why a value of a catalogued test is refused (US-21 AC26), or null inside its bounds, with
 *  none, or in a unit it does not take: a value past its plausible range, in the stored SI unit, is
 *  a slip of the number or unit. Names the number as given, what it converted to, and the end it
 *  passed, each as the matrix prints it, thousands separated. The words a person who typed it
 *  reads, without the closing full stop (a refusal's own, as every `EditRejection` message). */
export function labPlausibleFault(entry: LabCatalogEntry, typed: number, unit: string): { message: string; bound: 'above' | 'below' } | null {
  const fault = labPlausibleBound(entry, typed, unit);
  if (!fault) return null;
  const converted = canonicalLabValue(entry, typed, unit)!;
  const range = LAB_PLAUSIBLE_RANGES[entry.key];
  const typedUnit = normalizeLabUnit(unit);
  const conversion = typedUnit.toLowerCase() === entry.unit.toLowerCase() ? '' : `${labNumberText(typed)} ${typedUnit} is ${labNumberText(converted.value)} ${entry.unit}. `;
  return { message: `${conversion}${entry.label} ${fault} ${labNumberText(fault === 'below' ? range.min : range.max)} ${entry.unit} is almost certainly a typing or unit mistake: check the number and its unit`, bound: fault };
}

/**
 * Rule 8 for a lab value: the row a catalogued test is STORED in, or the
 * refusal. The write doors — `appendLabValue`, `bulkAppendValues`, the lab
 * branch of `correctValue` and the Health Records import — all come here, because a second opinion
 * about a factor is a wrong lab result. So does the plausible range (US-21 AC26): a number past it
 * is refused on every door, `fault: 'implausible'` with the end it passed.
 *
 * A test the catalogue does not know is returned untouched: there is no SI
 * definition to convert it to, and refusing it would throw the value away.
 */
export function toStoredLab(
  entry: LabCatalogEntry | undefined, value: number, unit: string,
  referenceLow?: number | null, referenceHigh?: number | null,
): StoredLabRow | (EditRejection & { fault?: CountFault }) {
  const bounds = { referenceLow: referenceLow ?? null, referenceHigh: referenceHigh ?? null };
  if (!entry) return { value, unit, ...bounds };
  const canonical = canonicalLabRow(entry, { value, unit, ...bounds });
  if (!canonical) {
    // The refusal, in the shape a core metric's already takes: what it is
    // stored in, what spellings reach it, and the one that did not; or, for a
    // count per µL, what was wrong with the number (US-21 AC15).
    const fault = labCountFault(entry, { value, unit, ...bounds });
    return { ...reject('unknown-unit', labUnitRefusal(entry, unit, fault)), ...(fault ? { fault } : null) };
  }
  const implausible = labPlausibleFault(entry, value, unit);
  if (implausible) return { ...reject('invalid-value', implausible.message), fault: 'implausible', bound: implausible.bound };
  return canonical.stored;
}

/** Every active row (a legacy row with no status is active) by its slot — one pass, for a writer with many rows to place.
 *  A slot holding two is the row merge keeps (`slotKeeps`, US-07 AC30). */
export function slotIndex(file: RoadmapFile): Map<string, FileMeasurement | FileLabValue> {
  const index = new Map<string, FileMeasurement | FileLabValue>();
  for (const row of [...file.measurements, ...file.labValues]) if (isActive(row)) index.set(slotOfRow(row), slotKeeps(index.get(slotOfRow(row)), row));
  return index;
}

// ---------------------------------------------------------------------------
// A reviewed batch, written at once
// ---------------------------------------------------------------------------

/**
 * One reviewed row on its way into the record. `correctsId` is set when the
 * reviewer chose "Replace" on a slot another writer already holds — it turns
 * the write into a FHIR correction instead of a skip. Core values are already
 * SI canonical, but still validated here. The date is the day the reviewer
 * confirmed. A lab row still carries the unit
 * the report PRINTED — the conversion to SI happens here, at the write, so
 * there is one conversion site and the review table shows what the lab said.
 */
export type BulkRow =
  | { kind: 'measurement'; metricType: string; value: number; recordedAt: string; source: MeasurementSource; correctsId?: string; comparator?: Comparator }
  | {
      kind: 'lab'; metricName: string; value: number; unit: string; referenceLow?: number | null; referenceHigh?: number | null;
      recordedAt: string; source: MeasurementSource; correctsId?: string; comparator?: Comparator;
    };

/** One lab row the record would not store because the catalogue does not know
 *  that unit spelling for that test (US-21 phase 3): the key and the printed
 *  unit, never the value — that is what refusing the row protected. A number
 *  past its plausible range (`implausible`, US-21 AC26) is named only in
 *  `message`, the assistant's copy; the person's line names the bound. */
export interface LabUnitRefusal {
  key: string;
  unit: string;
  message: string;
  /** Set when the test takes the spelling and the NUMBER was refused (US-21 AC15, AC26). */
  fault?: CountFault;
  /** For `implausible`: the end of the plausible range it passed, named without the value (US-21 AC26). */
  bound?: 'above' | 'below';
}

export interface MeasurementRefusal {
  /** Zero-based index in the submitted batch. */
  index: number;
  metricType: string;
  reason: (typeof MEASUREMENT_REFUSAL_REASONS)[number];
  message: string;
  /** For `out-of-range`: which end of the accepted range it missed, so the
   *  refusal can name that end without the value (US-35 AC17). Absent for a
   *  blood pressure the wrong way up, whose message is `PRESSURE_ORDER` (US-02 AC8). */
  bound?: 'above' | 'below';
}

export interface BulkAppendResult {
  file: RoadmapFile;
  saved: Array<FileMeasurement | FileLabValue>;
  /** Rows that found their slot taken, or named a `correctsId` that was no longer the slot's active row. */
  skippedDuplicates: number;
  /**
   * Lab rows refused because the catalogue does not know that unit spelling
   * for that test, or, under a spelling it takes, for the number (`fault`,
   * US-21 AC15). The caller SHOWS these — a silently dropped value is the
   * failure this whole change exists to prevent — and counts one
   * `lab_unit_refused` event per spelling refusal only.
   */
  refused: LabUnitRefusal[];
  /** Invalid core rows, distinct from occupied slots and lab-unit refusals. */
  measurementRefusals: MeasurementRefusal[];
  futureRows: ReadonlySet<number>; // Indices of rows refused for their day.
  outcomes: BulkRowOutcome[]; // each submitted row's outcome, by its index (US-13 AC13)
}

/**
 * The website's bulk save and the connector's import commit, as one rule
 * (US-35 AC8): a row naming `correctsId` supersedes that row only if it is
 * STILL the active row in the same slot — a stale id (superseded on another
 * device since review) is skipped, never appended, because two active rows in
 * one slot must not exist; a row without one is skipped if the slot is taken,
 * including by an earlier row of this batch. Rows are appended on their own
 * `recordedAt`; a correction keeps the old row's date, as `correctValue` does.
 */
export function bulkAppendValues(file: RoadmapFile, rows: BulkRow[], now: string): BulkAppendResult {
  // US-29 AC4a: the reader drops such a row, so the save's readback would miss it and every later save fail.
  if (!rows.every((r) => isClinicalDay(r.recordedAt))) throw new Error('bulkAppendValues: every recordedAt must start with a real calendar day (YYYY-MM-DD)');
  // Each array copied once; rows are pushed and flipped in place after — O(rows + N).
  const measurements = [...file.measurements];
  const labValues = [...file.labValues];
  const saved: Array<FileMeasurement | FileLabValue> = [];
  let skippedDuplicates = 0;
  const futureRows = new Set<number>();
  const held = slotIndex(file);
  const taken = new Set(held.keys());
  // One index per list: a `correctsId` of the other kind must miss, not land on that list's row at the same position.
  const atMeasurement = new Map(measurements.map((m, i) => [m.id, i]));
  const atLab = new Map(labValues.map((l, i) => [l.id, i]));

  const refused: BulkAppendResult['refused'] = [];
  const measurementRefusals: MeasurementRefusal[] = [];
  const pressure = pressureDayFaults(rows, (metric, day) => held.get(slotKey('measurement', metric, day)), (metric, value) => !measurementValueFault(metric, value));
  const { outcomes, settle } = outcomeLog(() => ({ saved: saved.length, skipped: skippedDuplicates }));

  for (const [index, input] of rows.entries()) {
    // A lab row is CONVERTED before its slot is touched: a refused row must
    // not flip the active row it was going to replace.
    let makeRow: (recordedAt: string, correctsId: string | null) => FileMeasurement | FileLabValue;
    if (index > 0) settle();
    if (!input.correctsId && !canWriteDay(dayOf(input.recordedAt), now)) { futureRows.add(index); continue; } // a correction keeps its day (US-03 AC18)
    const { named, asLab, metric, slot: slotKind } = bulkRowTarget(input); // Brad D5 (US-66 AC6)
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
  const next = saved.length ? stampUpdatedAt({ ...file, measurements, labValues }, now) : file;
  return { file: next, saved, skippedDuplicates, refused, measurementRefusals, futureRows, outcomes };
}
