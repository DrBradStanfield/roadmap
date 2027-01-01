import { canonicalLabRow, correctionOffScale, displayLabUnit, foldName, labNameForUnit, labSlotKey, looseFold, labUnitRefusal, resolveLabCatalogEntry } from './lab-catalog';
import { bulkAppendValues, labPlausibleFault, toStoredLab, type LabUnitRefusal } from './record-edits-bulk';
import { bloodTestKeyOf, coreStored, createCoreRow, isActive, isBloodTestKey, isCoreRow } from './blood-tests';
import { resolveCoreMetricName } from './lab-extraction-units';
import { dayOf, latestDayOnEarth } from './merge';
import { slotKeeps } from './merge-rows';
import { CORE_BLOOD_UNITS, createLabValue, createMeasurement, type BloodMetric, type FileLabValue, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { UNIT_DEFS, type MetricType } from './units';
import { canonicalToReported, reportedToCanonical } from './units-reported';
import { comparatorOf } from './lab-limits';
import { formatLabValue, LAB_DAY_REFUSAL, labUnitRefusalLine, savedLabText } from './lab-series';
import { asText } from './readable-rows';
import { type MeasurementSource, METRIC_TYPES } from './validation';
import { newestCopyOfHalf, PRESSURE_NEEDS_BOTH, pressureAppendFault, pressureFault, saveOtherHalfAgain } from './pressure-halves';
import { coreUnitRefusal, slotKey, type SlotKind, measurementValueFault, newId, reject, resolveRecordedAt, sameLabQuantity, sameValue, slotOfRow, stampUpdatedAt,
  type EditContext, type EditRejection } from './record-edit-rules';

export { measurementValueFault, newId, resolveRecordedAt, sameLabQuantity, sameValue, slotOfRow, stampUpdatedAt, type EditContext, type EditRejection };
export type { LabQuantity } from './record-edit-rules';
export { moveBloodTest, planBloodTestMove, type MoveKeep, type MovePlan, type MoveRejection } from './record-edits-move';

export interface AppendMeasurementRequest extends EditContext {
  metricType: string;
  value: number;
  /** `value` is in this unit. Omit only for SI canonical values. Never guess the scale. */
  unit?: string | undefined;
  /** `YYYY-MM-DD` or timestamp. Defaults to the local day of `now`. */
  recordedAt?: string | undefined;
  source?: MeasurementSource | undefined;
}

export interface AppendLabValueRequest extends EditContext {
  /** Reported name. Catalogued tests use the catalogue key in storage. */
  metricName: string;
  /** Value and reference bounds in the printed unit. Catalogued tests convert to SI.
   * Uncatalogued tests stay as reported. */
  value: number;
  unit: string;
  referenceLow?: number | null | undefined;
  referenceHigh?: number | null | undefined;
  recordedAt?: string | undefined;
  source?: MeasurementSource | undefined;
}

export interface CorrectValueRequest extends EditContext {
  id: string;
  newValue: number;
  /** Omit for the stored unit. Uncatalogued tests refuse any supplied unit. */
  unit?: string | undefined;
  /** Value as read in the stored unit. Hosted MCP requires it because an agent may be misled. */
  expectedValue?: number | undefined;
  source?: MeasurementSource | undefined;
}

export interface EditSuccess<TRow> {
  ok: true;
  /** A new file. Leave the input file untouched. */
  file: RoadmapFile;
  row: TRow;
}

export type EditResult<TRow> = EditSuccess<TRow> | EditRejection;

export function validDay(day: string | null | undefined, ctx: EditContext): string | null {
  const resolved = day ? resolveRecordedAt(day, ctx) : null;
  return typeof resolved === 'string' ? resolved : null;
}

function toCanonicalUnit(metricType: string, value: number, unit: string | undefined): number | EditRejection {
  const def = UNIT_DEFS[metricType as MetricType];
  if (unit === undefined || !def) return value;
  const reported = reportedToCanonical(metricType as MetricType, value, unit);
  return reported ? reported.valueSI : coreUnitRefusal(metricType as MetricType, unit);
}

function checkMeasurementValue(metricType: string, value: number): EditRejection | null {
  const fault = measurementValueFault(metricType, value);
  return fault?.reason === 'out-of-range' ? { ...fault, message: `${fault.message} (got ${value})` } : fault;
}

function toStoredCore(
  metric: BloodMetric, value: number, unit: string, referenceLow?: number | null, referenceHigh?: number | null,
): NonNullable<ReturnType<typeof coreStored>> | EditRejection {
  const stored = coreStored(metric, value, unit, referenceLow, referenceHigh);
  if (!stored) return coreUnitRefusal(metric, unit);
  return checkMeasurementValue(metric, stored.value) ?? stored;
}

function withRow(file: RoadmapFile, key: 'measurements' | 'labValues', rows: Array<FileMeasurement | FileLabValue>, now: string): RoadmapFile {
  return stampUpdatedAt({ ...file, [key]: rows }, now);
}

export function findActiveInSlot(file: RoadmapFile, kind: SlotKind, metric: string, day: string): FileMeasurement | FileLabValue | undefined {
  const key = slotKey(kind, metric, day);
  return [...file.measurements, ...file.labValues].filter((row) => isActive(row) && slotOfRow(row) === key).reduce<FileMeasurement | FileLabValue | undefined>(slotKeeps(file.measurements), undefined);
}

export function appendMeasurement(file: RoadmapFile, request: AppendMeasurementRequest): EditResult<FileMeasurement | FileLabValue> {
  const { metricType, now } = request;
  if (!(METRIC_TYPES as readonly string[]).includes(metricType)) {
    return reject('unknown-metric', `"${metricType}" is not a core metric (${METRIC_TYPES.join(', ')})`);
  }
  const value = toCanonicalUnit(metricType, request.value, request.unit);
  if (typeof value !== 'number') return value;
  const invalid = checkMeasurementValue(metricType, value);
  if (invalid) return invalid;
  const recordedAt = resolveRecordedAt(request.recordedAt, request);
  if (typeof recordedAt !== 'string') return recordedAt;
  return insertMeasurement(file, { metricType, value, recordedAt, now, source: request.source });
}

type Placement = EditContext & { metricType: string; value: number; recordedAt: string; source?: MeasurementSource | undefined };

/** The web form supplies its own timestamp and canonical value. This skips the input range check. */
export function placeMeasurement(file: RoadmapFile, request: Placement): EditResult<FileMeasurement | FileLabValue> {
  const day = resolveRecordedAt(dayOf(request.recordedAt), { now: request.now, latestDay: latestDayOnEarth(request.now) });
  return typeof day === 'string' ? insertMeasurement(file, request) : day;
}

function insertMeasurement(file: RoadmapFile, request: Placement): EditResult<FileMeasurement | FileLabValue> {
  const { metricType, value, recordedAt, now, source } = request;
  const taken = findActiveInSlot(file, 'measurement', metricType, recordedAt);
  if (taken) {
    return reject('slot-occupied', `${metricType} already has a value on ${dayOf(recordedAt)}`, taken);
  }
  if (isBloodTestKey(metricType)) {
    const row = createCoreRow({ id: newId(), metric: metricType, value, recordedAt, createdAt: now, ...(source ? { source } : null) });
    return { ok: true, file: withRow(file, 'labValues', [...file.labValues, row], now), row };
  }
  const pressure = pressureAppendFault(file, metricType, value, recordedAt);
  if (pressure) return pressure;
  const row = createMeasurement({ id: newId(), metricType, value, recordedAt, createdAt: now, ...(source ? { source } : null) });
  return { ok: true, file: withRow(file, 'measurements', [...file.measurements, row], now), row };
}

export function appendLabValue(file: RoadmapFile, request: AppendLabValueRequest): EditResult<FileLabValue> {
  const { value, now } = request;
  // A count reported in % is its share.
  const entry = resolveLabCatalogEntry(labNameForUnit(request.metricName, request.unit));
  const metricName = entry?.key ?? foldName(request.metricName);
  if (!metricName) return reject('invalid-value', 'A lab value needs a test name');
  const bloodTest = bloodTestKeyOf(request.metricName);
  const coreMetric = bloodTest ? null : resolveCoreMetricName(request.metricName);
  if (coreMetric) {
    return reject('core-metric', coreMetric === 'height'
      ? `"${request.metricName}" belongs in profile.heightCm — use update_profile to update heightCm in cm`
      : `"${request.metricName}" is the core metric ${coreMetric} — write it as a measurement, in SI units`);
  }
  if (BLOOD_PRESSURE_NAMES.has(looseFold(request.metricName))) {
    return reject('core-metric', `${PRESSURE_NEEDS_BOTH} "${request.metricName}" is not a lab test`);
  }
  if (!Number.isFinite(value)) return reject('invalid-value', 'A value must be a finite number');
  if (!request.unit.trim()) return reject('invalid-value', NEEDS_UNIT);
  const recordedAt = resolveRecordedAt(request.recordedAt, request);
  if (typeof recordedAt !== 'string') return recordedAt;

  if (bloodTest) {
    const core = toStoredCore(bloodTest, value, request.unit, request.referenceLow, request.referenceHigh);
    if ('ok' in core) return core;
    const taken = findActiveInSlot(file, 'measurement', bloodTest, recordedAt);
    if (taken) return reject('slot-occupied', `${bloodTest} already has a value on ${dayOf(recordedAt)}`, taken);
    const row = createCoreRow({ id: newId(), metric: bloodTest, ...core, recordedAt, createdAt: now, ...(request.source ? { source: request.source } : null) });
    return { ok: true, file: withRow(file, 'labValues', [...file.labValues, row], now), row };
  }

  const stored = toStoredLab(entry, value, request.unit, request.referenceLow, request.referenceHigh);
  if ('ok' in stored) return stored;

  const taken = findActiveInSlot(file, 'lab', metricName, recordedAt);
  if (taken) {
    return reject('slot-occupied', `${metricName} already has a value on ${dayOf(recordedAt)}`, taken);
  }

  const row = createLabValue({
    id: newId(), metricName, ...stored,
    recordedAt, createdAt: now, ...(request.source ? { source: request.source } : null),
  });
  return { ok: true, file: withRow(file, 'labValues', [...file.labValues, row], now), row };
}

const NEEDS_UNIT = 'A lab value needs the unit the lab reported it in';

/** Use the existing series’ own name and unit. This flag skips vital-name and missing-unit checks. */
export interface AddLabValueRequest { metricName: string; unit: string; value: number; day?: string; existingSeries?: boolean }

/** `existingId` identifies a held result the caller may offer to replace. */
export type AddLabValueResult =
  | { ok: true; file: RoadmapFile; row: FileLabValue }
  | { ok: false; reason: 'invalid-value' | 'invalid-date' | 'unknown-unit' | 'slot-occupied' | 'core-metric' | 'not-found'; message: string; existingId?: string; refused?: LabUnitRefusal; bound?: 'above' | 'below' };

export const BLOOD_PRESSURE_NAMES = new Set(['blood pressure', 'bp', 'blood pressure systolic', 'blood pressure diastolic', 'bp systolic', 'bp diastolic']);

export function addLabValue(file: RoadmapFile, request: AddLabValueRequest, now: string): AddLabValueResult {
  const given = request.unit.trim();
  const name = labNameForUnit(request.metricName.trim(), given);
  if (!name) return { ok: false, reason: 'invalid-value', message: 'A lab value needs a test name.' };
  const series = labSlotKey(request.metricName.trim());
  if (request.existingSeries && !file.labValues.some((row) => !isCoreRow(row) && labSlotKey(row.metricName) === series)) {
    return { ok: false, reason: 'not-found', message: 'There is no such lab test in your record.' };
  }
  const vital = !request.existingSeries && !bloodTestKeyOf(name) && (resolveCoreMetricName(name) || BLOOD_PRESSURE_NAMES.has(looseFold(name)));
  if (vital) return { ok: false, reason: 'core-metric', message: `"${name}" is not a lab test: add it from its own row.` };
  if (!Number.isFinite(request.value) || request.value < 0) return { ok: false, reason: 'invalid-value', message: 'A lab value is a number, 0 or more.' };
  const day = resolveRecordedAt(request.day, { now });
  if (typeof day !== 'string') return { ok: false, reason: 'invalid-date', message: LAB_DAY_REFUSAL };
  const entry = resolveLabCatalogEntry(name);
  if (!given && !entry && !bloodTestKeyOf(name) && !request.existingSeries) return { ok: false, reason: 'invalid-value', message: NEEDS_UNIT };
  const implausible = entry && labPlausibleFault(entry, request.value, given);
  if (implausible) return { ok: false, reason: 'invalid-value', message: `${implausible.message}.` };
  const exact = !!entry && displayLabUnit(given, entry) === entry.unit;
  const metricName = exact ? entry!.key : name;
  const unit = exact ? entry!.unit : given;
  const result = bulkAppendValues(file, [{ kind: 'lab', metricName, value: request.value, unit, recordedAt: `${day}T00:00:00.000Z`, source: 'manual' }], now);
  if (result.saved.length) return { ok: true, file: result.file, row: result.saved[0] as FileLabValue };
  const [refused] = result.refused;
  if (refused) return { ok: false, reason: 'unknown-unit', message: labUnitRefusalLine(refused.key, refused.unit, refused.fault, refused.bound), refused };
  const [range] = result.measurementRefusals;
  if (range) return { ok: false, reason: 'invalid-value', message: range.message, ...(range.bound ? { bound: range.bound } : null) };
  const core = bloodTestKeyOf(metricName);
  const taken = (core ? findActiveInSlot(file, 'measurement', core, day) : findActiveInSlot(file, 'lab', metricName, day)) as FileLabValue | undefined;
  if (!taken) return { ok: false, reason: 'slot-occupied', message: 'That test already has a value for that date.' };
  if (core) {
    const { comparator } = comparatorOf(taken);
    const shown = canonicalToReported(core, taken.value, unit) ?? taken.value;
    const same = !comparator && (Number(formatLabValue(shown)) === request.value || sameValue(coreStored(core, request.value, unit)?.value ?? NaN, taken.value));
    return {
      ok: false, reason: 'slot-occupied',
      message: `That test already has ${savedLabText(shown, comparator)} ${displayLabUnit(unit)} for that date.`,
      ...(same ? null : { existingId: taken.id }),
    };
  }
  const takenUnit = displayLabUnit(taken.unit ?? '', entry);
  const { comparator } = comparatorOf(taken);
  const replaceable = takenUnit === displayLabUnit(unit, entry)
    && !sameLabQuantity({ name: taken.metricName, value: taken.value, unit: taken.unit ?? '', comparator }, { name: metricName, value: request.value, unit });
  return {
    ok: false, reason: 'slot-occupied',
    message: `That test already has ${savedLabText(taken.value, comparator)} ${takenUnit} for that date.`,
    ...(replaceable ? { existingId: taken.id } : null),
  };
}

/** A correction is exact and keeps the original date. Only a blood test move changes the day.
 * Leave other active rows in the slot for merge to reconcile. One half of a blood pressure saves both. */
export function correctValue(file: RoadmapFile, request: CorrectValueRequest): EditResult<FileMeasurement | FileLabValue> {
  const { now } = request;
  const named = file.measurements.find((m) => m.id === request.id);
  const found = named && newestCopyOfHalf(file.measurements, named);
  const id = found?.id ?? request.id;
  const lab = found ? undefined : file.labValues.find((l) => l.id === id);
  const core = lab && isCoreRow(lab) ? lab : undefined;
  const measurement = found ?? (core ? { ...core, metricType: core.metricName } : undefined);
  const old = measurement ?? lab;
  if (!old) return reject('not-found', `No value in this record has id ${id}`);
  if (!isActive(old)) return reject('not-active', `Value ${id} is already entered-in-error; correct the active row for that day, if there is one`);
  // Do not echo either value; a guessing caller must not learn the stored value.
  if (request.expectedValue !== undefined && !sameValue(old.value, request.expectedValue)) {
    return reject('value-changed', `Row ${id} does not hold the value you expected; read the record again before correcting`);
  }
  if (!Number.isFinite(request.newValue)) return reject('invalid-value', 'A value must be a finite number');

  if (measurement) {
    if (!(METRIC_TYPES as readonly string[]).includes(measurement.metricType)) return reject('unknown-metric', 'Unknown core metric');
    const newValue = toCanonicalUnit(measurement.metricType, request.newValue, request.unit);
    if (typeof newValue !== 'number') return newValue;
    const invalid = checkMeasurementValue(measurement.metricType, newValue) ?? pressureFault(file, measurement.metricType, newValue, measurement.recordedAt);
    if (invalid) return invalid;
    if (core) {
      const { comparator: _limit, ...exact } = core;
      const row: FileLabValue = {
        ...exact, id: newId(), value: newValue, unit: CORE_BLOOD_UNITS[core.metricName], createdAt: now,
        source: request.source ?? 'manual_correction', status: 'active', correctsId: id,
      };
      const rows = file.labValues.map((l) => (l.id === id ? { ...l, status: 'entered-in-error' as const } : l));
      return { ok: true, file: withRow(file, 'labValues', [...rows, row], now), row };
    }
    const row = createMeasurement({
      id: newId(), metricType: measurement.metricType, value: newValue,
      recordedAt: measurement.recordedAt, createdAt: now,
      source: request.source ?? 'manual_correction', correctsId: id,
    });
    const rows = file.measurements.map((m) => (m.id === id ? { ...m, status: 'entered-in-error' as const } : m));
    return { ok: true, file: withRow(file, 'measurements', saveOtherHalfAgain([...rows, row], row), now), row };
  }

  const labRow = lab as FileLabValue;
  const entry = resolveLabCatalogEntry(labRow.metricName);
  if (request.unit !== undefined && !entry) {
    return reject('unknown-unit', `${asText(labRow.metricName)} is stored in the unit it was reported in (${asText(labRow.unit)}) — correct the number only`);
  }
  const implausible = entry && labPlausibleFault(entry, request.newValue, request.unit ?? labRow.unit);
  if (implausible) return reject('invalid-value', `${implausible.message}.`);
  const stored = request.unit === undefined
    ? { value: request.newValue, unit: labRow.unit }
    : toStoredLab(entry, request.newValue, request.unit);
  if ('ok' in stored) return stored;
  // The old reference range is in the old unit. Drop it on a unit change to avoid misreading it.
  const relabelled = stored.unit !== labRow.unit;
  if (entry && request.unit !== undefined) {
    // A count per µL needs the held range on the canonical scale. K/uL already has factor 1.
    const held = canonicalLabRow(entry, labRow);
    if (held?.factor === 1 && correctionOffScale(entry, request.unit, stored.value, held.stored.referenceLow, held.stored.referenceHigh)) {
      return reject('unknown-unit', labUnitRefusal(entry, request.unit, 'scale'));
    }
  }
  const { comparator: _limit, ...exact } = labRow;
  const row: FileLabValue = {
    ...exact,
    id: newId(), value: stored.value, unit: stored.unit, createdAt: now,
    ...(relabelled ? { referenceLow: null, referenceHigh: null } : null),
    source: request.source ?? 'manual_correction', status: 'active', correctsId: id,
  };
  const rows = file.labValues.map((l) => (l.id === id ? { ...l, status: 'entered-in-error' as const } : l));
  return { ok: true, file: withRow(file, 'labValues', [...rows, row], now), row };
}
