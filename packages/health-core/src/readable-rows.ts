// Unreadable rows and profile fields must stay in the file.
// Only readers use `readableView(file).file`. Writers and merges take the record itself.
import { BLOOD_TEST_METRICS } from './mappings';
import { METRIC_TYPES } from './validation';
import { MEDICATION_KEYS } from './upsert-schemas';
import { LPA_UNITS, UNIT_SYSTEMS } from './units';
import { ALCOHOL_ANSWERS, isSex } from './profile-codes';
import { isComparator } from './lab-limits';
import { ROW_ARRAYS, SCREENING_TEST_IDS, type RoadmapFile, type RowArray } from './roadmap-file';

type Row = Record<string, unknown>;

const METRICS: ReadonlySet<unknown> = new Set(METRIC_TYPES.filter((metric) => !BLOOD_TEST_METRICS.includes(metric)));
const MEDICATIONS: ReadonlySet<unknown> = new Set(MEDICATION_KEYS);
const isNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const opt = (test: (v: unknown) => boolean) => (v: unknown) => v === undefined || v === null || test(v);
const optString = opt((v) => typeof v === 'string');
const optNumber = opt(isNumber);
const oneOf = (words: readonly unknown[]) => opt((v) => words.includes(v));
const strings = (r: Row, fields: readonly string[]) => fields.every((field) => optString(r[field]));
// An invalid comparator, including null, could turn a bound into an exact value.
const comparator = (r: Row) => r.comparator === undefined || isComparator(r.comparator);

const medication = (r: Row) => MEDICATIONS.has(r.medicationKey) && strings(r, ['drugName', 'doseUnit', 'changeType', 'updatedAt'])
  && optNumber(r.doseValue);
const supplement = (r: Row) => typeof r.supplementKey === 'string'
  && strings(r, ['supplementName', 'doseUnit', 'status', 'startedAt', 'changeType', 'updatedAt']) && optNumber(r.doseValue);

const nullableText = (v: unknown) => v === null || typeof v === 'string';
const details = (v: unknown) => Array.isArray(v) && v.every((item: unknown) =>
  isObject(item) && typeof item.path === 'string'
  && (typeof item.value === 'string' || typeof item.value === 'boolean' || isNumber(item.value)));
const versionRef = (r: Row) => typeof r.createdAt === 'string' && typeof r.externalId === 'string';

// Migration guarantees an object with a string id and a clinical day where one is due.
const ROWS = {
  measurements: (r: Row) => METRICS.has(r.metricType) && isNumber(r.value) && comparator(r)
    && strings(r, ['status', 'createdAt', 'source', 'correctsId', 'externalId']),
  labValues: (r: Row) => typeof r.metricName === 'string' && isNumber(r.value) && comparator(r) && optNumber(r.referenceLow) && optNumber(r.referenceHigh)
    && strings(r, ['unit', 'status', 'createdAt', 'source', 'correctsId', 'externalId']),
  medications: medication,
  medicationHistory: medication,
  medicationDecisions: (r: Row) => versionRef(r) && typeof r.medicationKey === 'string'
    && ['confirmed', 'kept', 'stopped', 'dismissed', 'removed'].some((action) => action === r.action),
  medicationRecords: (r: Row) => versionRef(r) && r.source === 'health_records'
    && (r.status === 'active' || r.status === 'entered-in-error')
    && ['MedicationStatement', 'MedicationRequest', 'MedicationOrder', 'MedicationDispense'].some((type) => type === r.resourceType)
    && ['sourceId', 'fhirId', 'fhirVersion'].every((key) => typeof r[key] === 'string')
    && ['correctsId', 'lastUpdated', 'versionId', 'displayName', 'providerStatus'].every((key) => nullableText(r[key]))
    && Array.isArray(r.codes) && r.codes.every((code: unknown) => isObject(code) && nullableText(code.system)
      && nullableText(code.code) && nullableText(code.display))
    && details(r.dates) && details(r.directions) && details(r.qualifiers),
  supplements: supplement,
  supplementHistory: supplement,
  documents: (r: Row) => strings(r, ['title', 'type', 'date', 'fileRef', 'contentHash', 'mimeType', 'extractedText', 'addedAt', 'sourceFileName'])
    && opt(isObject)(r.metadata) && opt((v) => typeof v === 'boolean')(r.deleted),
  screeningHistory: (r: Row) => (SCREENING_TEST_IDS as readonly unknown[]).includes(r.screening) && typeof r.method === 'string'
    && typeof r.date === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.date) && strings(r, ['result', 'createdAt', 'status', 'correctsId']),
} as const satisfies Record<RowArray, (r: Row) => boolean>;

const PROFILE: Record<string, (v: unknown) => boolean> = {
  sex: opt(isSex),
  birthYear: optNumber,
  birthMonth: optNumber,
  heightCm: optNumber,
  unitSystem: oneOf(UNIT_SYSTEMS),
  unitOverrides: opt(isObject),
  lpaUnit: oneOf(LPA_UNITS),
  inbox: opt((v) => typeof v === 'boolean'),
  reportEmailCaptured: opt((v) => typeof v === 'boolean'),
  alcohol: oneOf(ALCOHOL_ANSWERS),
};
const PROFILE_FIELDS = Object.entries(PROFILE);

export function isReadableRow(key: RowArray, row: unknown): boolean {
  return isObject(row) && ROWS[key](row as Row);
}

// A hidden lab row's name or unit may be any JSON.
// `String` can throw if the object's own `toString` is not a function.
export function asText(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
}

type ChainRow = { id: string; value: number; correctsId?: string | null; comparator?: unknown; source?: unknown };

// A manual correction that changes the value is exact. Moves keep the value.
// Readers and moves ignore a copied comparator. The file keeps it as written.
export function effectiveComparator<R extends ChainRow>(rows: readonly R[], row: R): R['comparator'] | undefined {
  return comparatorAlong(row, indexOnce(rows));
}

function indexOnce<R extends ChainRow>(rows: readonly R[]): () => ReadonlyMap<string, R> {
  let byId: Map<string, R> | undefined;
  return () => (byId ??= new Map(rows.map((r) => [r.id, r])));
}

function comparatorAlong<R extends ChainRow>(row: R, index: () => ReadonlyMap<string, R>): R['comparator'] | undefined {
  if (row.comparator === undefined || typeof row.correctsId !== 'string') return row.comparator;
  const byId = index();
  let current = row;
  for (let steps = 0; typeof current.correctsId === 'string' && steps < 1000; steps++) {
    const parent = byId.get(current.correctsId);
    if (!parent) break;
    if (parent.value !== current.value) {
      return current.source === 'manual_correction' && current.comparator !== undefined ? undefined : row.comparator;
    }
    current = parent;
  }
  return row.comparator;
}

export function withEffectiveComparator<R extends ChainRow>(rows: readonly R[], row: R): R {
  return exactAlong(row, indexOnce(rows));
}

function exactAlong<R extends ChainRow>(row: R, index: () => ReadonlyMap<string, R>): R {
  if (row.comparator === undefined || comparatorAlong(row, index) !== undefined) return row;
  const { comparator: _copied, ...exact } = row;
  return exact as R;
}

function shown(row: Row): boolean {
  return row.status !== 'entered-in-error' && row.deleted !== true;
}

export interface ReadableView {
  file: RoadmapFile;
  // Unreadable rows a reader would have shown, plus unreadable profile fields.
  count: number;
}

// In-place edits must change an array length or replace the profile to invalidate the view.
interface Cached { lengths: number[]; profile: unknown; view: ReadableView }
const views = new WeakMap<RoadmapFile, Cached>();

// A view's own view keeps the same count.
export function readableView(file: RoadmapFile): ReadableView {
  const lengths = ROW_ARRAYS.map((key) => file[key].length);
  const seen = views.get(file);
  if (seen && seen.profile === file.profile && seen.lengths.every((n, i) => n === lengths[i])) return seen.view;

  const profile = file.profile as unknown as Row;
  const badFields = PROFILE_FIELDS.filter(([field, valid]) => !valid(profile[field])).map(([field]) => field);
  const badArrays = ROW_ARRAYS.filter((key) => !(file[key] as unknown as Row[]).every((row) => ROWS[key](row)));
  const repaired = (['measurements', 'labValues'] as const).filter((key) => {
    const rows = file[key] as unknown as ChainRow[];
    const index = indexOnce(rows);
    return rows.some((row) => exactAlong(row, index) !== row);
  });
  let view: ReadableView = { file, count: 0 };
  if (badFields.length > 0 || badArrays.length > 0 || repaired.length > 0) {
    let count = badFields.length;
    const out: Record<string, unknown> = { ...file };
    for (const key of badArrays) {
      const rows = file[key] as unknown as Row[];
      out[key] = rows.filter((row) => {
        if (ROWS[key](row)) return true;
        if (shown(row)) count++;
        return false;
      });
    }
    for (const key of repaired) {
      const rows = out[key] as ChainRow[];
      const index = indexOnce(rows);
      out[key] = rows.map((row) => exactAlong(row, index));
    }
    if (badFields.length > 0) out.profile = Object.fromEntries(Object.entries(profile).filter(([field]) => !badFields.includes(field)));
    view = { file: out as unknown as RoadmapFile, count };
    views.set(view.file, { lengths: ROW_ARRAYS.map((key) => view.file[key].length), profile: view.file.profile, view });
  }
  views.set(file, { lengths, profile: file.profile, view });
  return view;
}

export function unreadableNote(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? '1 entry in your record could not be read, so it is kept unchanged and not shown.'
    : `${count} entries in your record could not be read, so they are kept unchanged and not shown.`;
}
