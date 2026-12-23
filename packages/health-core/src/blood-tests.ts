import { CORE_SUFFIX, isBloodTestKey, isCoreRow, isFoldRow, labRowSlot, v2FormOf } from './core-rows';
import { resolveCoreMetricName } from './lab-extraction-units';
import { dayOf } from './merge';
import { rowIsNewer } from './merge-rows';
import { measurementValueFault } from './record-edit-rules';
import { CORE_BLOOD_UNITS, createLabValue, type FileLabValue, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { type MetricType } from './units';
import { reportedToCanonical } from './units-reported';

export { isBloodTestKey, isCoreRow, labRowSlot };

/** An old row named "creatinine" may be urine, so it is not folded. */
export const FOLD_CREATININE = false;

export function bloodTestKeyOf(name: string): MetricType | null {
  const metric = resolveCoreMetricName(name);
  return isBloodTestKey(metric) ? metric : null;
}

/** The caller checks only the converted value against the allowed range. */
export function coreStored(
  metric: MetricType, value: number, unit: string, referenceLow?: number | null, referenceHigh?: number | null,
): Pick<FileLabValue, 'value' | 'unit' | 'referenceLow' | 'referenceHigh'> | null {
  const si = (n: number) => reportedToCanonical(metric, n, unit)?.valueSI;
  const valueSI = si(value);
  if (valueSI === undefined) return null;
  const bound = (n: number | null | undefined) => (n == null ? null : si(n) ?? null);
  return { value: valueSI, unit: CORE_BLOOD_UNITS[metric], referenceLow: bound(referenceLow), referenceHigh: bound(referenceHigh) };
}

export function createCoreRow(
  fields: Pick<FileLabValue, 'id' | 'value' | 'recordedAt' | 'createdAt'> & { metric: string }
    & Partial<Pick<FileLabValue, 'referenceLow' | 'referenceHigh' | 'source' | 'status' | 'correctsId' | 'comparator'>>,
): FileLabValue {
  const { metric, ...rest } = fields;
  return { ...createLabValue({ ...rest, metricName: metric, unit: CORE_BLOOD_UNITS[metric] }), core: true };
}

const LAB_FIELDS = ['metricName', 'unit', 'referenceLow', 'referenceHigh', 'core'];

function movable(row: FileMeasurement): boolean {
  return isBloodTestKey(row.metricType) && !LAB_FIELDS.some((field) => field in row);
}

// Move unreadable blood rows too unless a lab field would be overwritten.
// Keep every other field verbatim, including externalId: null, so v2FormOf gives back the old bytes.
export function moveBloodMeasurements(
  measurements: FileMeasurement[], labValues: FileLabValue[],
): { measurements: FileMeasurement[]; labValues: FileLabValue[] } {
  if (!measurements.some(movable)) return { measurements, labValues };
  const moved = measurements.filter(movable).map(({ metricType, ...rest }): FileLabValue => ({
    ...rest, metricName: metricType, unit: CORE_BLOOD_UNITS[metricType], referenceLow: null, referenceHigh: null, core: true,
  }));
  return { measurements: measurements.filter((row) => !movable(row)), labValues: [...labValues, ...moved] };
}

function foldOf(row: FileLabValue): FileLabValue | null {
  if (row.status !== 'active' || row.core === true || typeof row.metricName !== 'string'
    || typeof row.value !== 'number' || typeof row.unit !== 'string') return null;
  const bounds = [row.referenceLow, row.referenceHigh];
  if (!bounds.every((n) => n == null || (typeof n === 'number' && Number.isFinite(n)))) return null;
  const metric = bloodTestKeyOf(row.metricName);
  if (!metric || (metric === 'creatinine' && !FOLD_CREATININE)) return null;
  const stored = coreStored(metric, row.value, row.unit, row.referenceLow, row.referenceHigh);
  if (!stored || measurementValueFault(metric, stored.value)) return null;
  return { ...row, ...stored, id: `${row.id}${CORE_SUFFIX}`, metricName: metric, core: true, status: 'active', correctsId: row.id };
}

const slotOn = (row: FileLabValue) => `${labRowSlot(row)}@${dayOf(row.recordedAt)}`;

// An active core value beats every fold for the same test and day.
// Between folds, the newer createdAt, then id, wins. Each original becomes entered-in-error.
export function foldLegacyCoreRows(rows: FileLabValue[]): FileLabValue[] {
  const ids = new Set(rows.map((row) => row.id));
  const folds = new Map<FileLabValue, FileLabValue>();
  for (const row of rows) {
    const fold = foldOf(row);
    if (fold && !ids.has(fold.id)) folds.set(row, fold);
  }
  if (folds.size === 0) return rows;
  const held = new Set(rows.filter((row) => row.status === 'active' && isCoreRow(row)).map(slotOn));
  const winners = new Map<string, FileLabValue>();
  for (const fold of folds.values()) {
    const slot = slotOn(fold);
    const winner = winners.get(slot);
    if (!held.has(slot) && (!winner || rowIsNewer(fold, winner))) winners.set(slot, fold);
  }
  return rows.flatMap((row) => {
    const fold = folds.get(row);
    if (!fold) return [row];
    const status = winners.get(slotOn(fold)) === fold ? 'active' : 'entered-in-error';
    return [{ ...row, status: 'entered-in-error' }, { ...fold, status }];
  });
}

export const isActive = (row: { status?: string }) => row.status === undefined || row.status === 'active';

// After migration, readers count only active core lab rows in their core unit.
export function bloodTestRows(file: Pick<RoadmapFile, 'labValues'>): Array<FileLabValue & { metricType: string }> {
  return file.labValues
    .filter((row) => isActive(row) && isCoreRow(row) && row.unit === CORE_BLOOD_UNITS[row.metricName])
    .map((row) => ({ ...row, metricType: row.metricName }));
}

export function currentValueRows(file: Pick<RoadmapFile, 'measurements' | 'labValues'>): Array<FileMeasurement | (FileLabValue & { metricType: string })> {
  // A refused blood row is unreadable. Movable ones still count for unmigrated records.
  const stuck = (m: FileMeasurement) => isBloodTestKey(m.metricType) && !movable(m);
  return [...file.measurements.filter((m) => isActive(m) && !stuck(m)), ...bloodTestRows(file)];
}

/** Rollback leaves folds in labValues. */
export function toOldShape(file: RoadmapFile): RoadmapFile {
  const back = (row: FileLabValue) => !isFoldRow(row) && v2FormOf(row) !== row;
  return {
    ...file,
    measurements: [...file.measurements, ...file.labValues.filter(back).map((row) => v2FormOf(row) as FileMeasurement)],
    labValues: file.labValues.filter((row) => !back(row)),
  };
}

/** Cap usage counts. Never report a name or a value. */
const REPORT_CAP = 1000;

// `before` is the record as read, `after` the migrated record.
// `keptApart` counts active rows with core names that remain non-core.
export function bloodTableReport(
  before: Pick<RoadmapFile, 'measurements' | 'labValues'>, after: Pick<RoadmapFile, 'labValues'>,
): { moved: number; folded: number; keptApart: number } {
  const cap = (n: number) => Math.min(n, REPORT_CAP);
  const afterIds = new Set(after.labValues.map((row) => row.id));
  const beforeIds = new Set(before.labValues.map((row) => row.id));
  return {
    moved: cap(before.measurements.filter((row) => isBloodTestKey(row.metricType) && afterIds.has(row.id)).length),
    folded: cap(after.labValues.filter((row) => isFoldRow(row) && !beforeIds.has(row.id)).length),
    keptApart: cap(after.labValues.filter((row) => row.status === 'active' && row.core !== true
      && typeof row.metricName === 'string' && bloodTestKeyOf(row.metricName)).length),
  };
}
