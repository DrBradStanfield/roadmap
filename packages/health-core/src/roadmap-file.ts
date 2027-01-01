import type { AlcoholAnswer, Suggestion, ScreeningInputs } from './types';
import type { MeasurementSource, MeasurementStatus, DocumentType } from './validation';
import { UNIT_DEFS, type LpaUnit } from './units';
import type { FileMedicationDecision, FileMedicationRecord } from './medication-record';
import type { Comparator } from './lab-limits';
export type { FileMedicationDecision, FileMedicationRecord } from './medication-record';

export const BASE_SCHEMA_VERSION = 1;

/** Older readers must refuse files with `erasedRows` or they can shrink the list or erase without listing. */
export const ERASED_ROWS_SCHEMA_VERSION = 2;

/** Older readers must refuse core rows of any status. They group core and lab creatinine
 *  together and permanently mark one as entered in error. */
export const CORE_ROWS_SCHEMA_VERSION = 3;

/** Older readers must refuse screening history rows of any status.
 *  Saving a stale copy can overwrite newer rows. */
export const SCREENING_HISTORY_SCHEMA_VERSION = 4;

/** Earlier writers would overwrite provider versions or choices on conflict. */
export const MEDICATION_RECORDS_SCHEMA_VERSION = 5;

/** Highest version this app reads. Bump only when an older reader would damage the on-disk shape. */
export const CURRENT_SCHEMA_VERSION = 5;

/** Every migration, merge, erase and edit must stamp through this. Never lower a supported version.
 *  Token rows require at least v2. Older readers hide only the top-level token from agents. */
export function recordSchemaVersion(file: {
  schemaVersion?: unknown; erasedRows?: unknown; labValues?: readonly unknown[]; reminderOptIn?: { tokens?: readonly unknown[] } | undefined;
  screeningHistory?: readonly unknown[];
  medicationRecords?: readonly unknown[];
  medicationDecisions?: readonly unknown[];
}): number {
  const stated = file.schemaVersion;
  const base = typeof stated === 'number' && stated >= BASE_SCHEMA_VERSION ? Math.min(CURRENT_SCHEMA_VERSION, Math.floor(stated)) : BASE_SCHEMA_VERSION;
  const core = (file.labValues ?? []).some((row) => typeof row === 'object' && row !== null && (row as { core?: unknown }).core === true);
  const tokens = file.reminderOptIn?.tokens;
  const listed = file.erasedRows || (Array.isArray(tokens) && tokens.length > 0);
  const history = (file.screeningHistory?.length ?? 0) > 0;
  return Math.max(base, listed ? ERASED_ROWS_SCHEMA_VERSION : BASE_SCHEMA_VERSION, core ? CORE_ROWS_SCHEMA_VERSION : BASE_SCHEMA_VERSION,
    history ? SCREENING_HISTORY_SCHEMA_VERSION : BASE_SCHEMA_VERSION,
    file.medicationRecords?.length || file.medicationDecisions?.length ? MEDICATION_RECORDS_SCHEMA_VERSION : BASE_SCHEMA_VERSION);
}

export interface SyncStamp {
  /** ISO 8601 wall-clock of the last write, primary merge key. */
  updatedAt: string;
  /** One past the stamp the write replaced. Breaks ties in time. Absent reads as 0. */
  lamport?: number;
}

export interface RoadmapFileMeta {
  createdAt: string;      // ISO 8601, earliest creation across devices
  updatedAt: string;      // ISO 8601
  lastDeviceId: string;
  lamport: number;        // monotonic per device
  /** Higher epoch wins so union merge cannot resurrect erased rows. Absent reads as 0.
   *  With full list coverage, keep losing rows whose root ids no erase listed. */
  eraseEpoch?: number;
  /** Stamp every epoch bump in ISO 8601 UTC, at least 1 ms past the last seen write.
   *  Without list coverage, only rows in merge.ts CREATED_STAMPS created at or after this instant survive from the losing copy. */
  erasedAt?: string;      // If both list coverage and timestamp are missing, none survive.
}

/** The object's stamp is its newest write. Without fieldStamps, it applies to every field. */
export interface FieldStamped extends SyncStamp {
  fieldStamps?: Record<string, SyncStamp>;
}

export interface RoadmapProfile extends FieldStamped {
  sex?: 'male' | 'female';
  birthYear?: number;
  birthMonth?: number;
  heightCm?: number;
  unitSystem?: 'si' | 'conventional';
  /** Display units by metric. */
  unitOverrides?: Record<string, 'si' | 'conventional'>;
  /** Absent: US units give mg/dL, any other nmol/L. */
  lpaUnit?: LpaUnit;
  /** Set only to true after email submission so Shopify never asks again. */
  reportEmailCaptured?: boolean;
  inbox?: boolean;
  /** Absent: never answered. null: explicitly cleared (stamped clear). */
  alcohol?: AlcoholAnswer | null;
}

export interface FileMeasurement {
  id: string;
  metricType: string;
  value: number;            // SI canonical unit
  recordedAt: string;       // ISO 8601; slot key (by day) with metricType
  createdAt: string;        // ISO 8601; within-slot recency tiebreak
  source: MeasurementSource;
  status: MeasurementStatus;
  correctsId: string | null;
  externalId: string | null; // e.g. HealthKit sample UUID for dedup
  /** Only a lab upload sets this. `value` is then the printed bound. Absent means an exact value. */
  comparator?: Comparator;
}

/** Changing any unit string requires a schema bump so two builds do not move the same row differently. */
export const BLOOD_KEYS = ['hba1c', 'creatinine', 'psa', 'apob', 'ldl', 'total_cholesterol', 'hdl', 'triglycerides', 'lpa'] as const;
export type BloodMetric = typeof BLOOD_KEYS[number];

export const CORE_BLOOD_UNITS: Readonly<Record<BloodMetric, string> & Record<string, string>> = {
  hba1c: UNIT_DEFS.hba1c.canonical,
  creatinine: UNIT_DEFS.creatinine.canonical,
  psa: UNIT_DEFS.psa.canonical,
  apob: UNIT_DEFS.apob.canonical,
  ldl: UNIT_DEFS.ldl.canonical,
  total_cholesterol: UNIT_DEFS.total_cholesterol.canonical,
  hdl: UNIT_DEFS.hdl.canonical,
  triglycerides: UNIT_DEFS.triglycerides.canonical,
  lpa: UNIT_DEFS.lpa.canonical,
};

export interface FileLabValue {
  id: string;
  metricName: string;       // free-form, e.g. 'ferritin'; core rows use the CORE_BLOOD_UNITS key
  value: number;
  unit: string;             // CORE_BLOOD_UNITS for core rows, catalogue SI unit for known tests, as reported otherwise
  referenceLow: number | null;
  referenceHigh: number | null;
  recordedAt: string;       // ISO 8601; slot key (by day) with metricName
  createdAt: string;
  source: MeasurementSource;
  status: MeasurementStatus;
  correctsId: string | null;
  /** Originating system identity and version as `identity#version`. */
  externalId?: string | null;
  /** Set only by a core write path after conversion and range check; never infer from metricName. */
  core?: true;
  /** `value` is the printed bound; absent means an exact value. */
  comparator?: Comparator;
}

/** Must be recorded at write time; deriving at read time from merged rows mislabels under clock skew. */
export type HistoryChangeType = 'started' | 'stopped' | 'dose_changed' | 'switched';

export interface FileMedication extends SyncStamp {
  id: string;
  medicationKey: string;
  drugName: string;         // e.g. 'atorvastatin', 'yes', 'not_yet'
  doseValue: number | null;
  doseUnit: string | null;
  /** Present only on `medicationHistory` rows; absent on current-state rows. */
  changeType?: HistoryChangeType;
}

export interface FileSupplement extends SyncStamp {
  id: string;
  supplementKey: string;
  supplementName: string;
  doseValue: number | null;
  doseUnit: string | null;
  status: 'active' | 'stopped';
  startedAt: string;
  /** Present only on `supplementHistory` rows; absent on current-state rows. */
  changeType?: HistoryChangeType;
}

export type FileScreenings = ScreeningInputs & FieldStamped;

export const SCREENING_TEST_IDS = ['colorectal', 'breast', 'cervical', 'lung', 'prostate', 'dexa'] as const;
export type ScreeningTestId = (typeof SCREENING_TEST_IDS)[number];

/** Append-only; slot key is (screening, method, date) with at most one active row, and `entered-in-error` is sticky. */
export interface FileScreeningTest {
  id: string;
  screening: ScreeningTestId;
  method: string;         // Screening choice option value
  date: string;             // YYYY-MM
  result: string | null;  // Result option value, null when none was given
  createdAt: string;        // ISO 8601; within-slot recency and erase-gate stamp
  status: MeasurementStatus;
  correctsId: string | null;
}

export interface FileReminderPreference extends SyncStamp {
  category: string;
  enabled: boolean;
}

/** Cancellation must flip `status` rather than delete the object, because an absent field cannot win merge. */
export interface FileReminderOptIn extends ReminderTokenRow {
  /** Newest row of every other token, sorted by token. Omit when there are none. */
  tokens?: ReminderTokenRow[];
}

export interface ReminderTokenRow extends SyncStamp {
  status: 'active' | 'cancelled';
  /** Opaque server-issued capability for the reminder schedule only.
   *  The server also stores it for the unsubscribe link. */
  token: string;
  /** Provider-verified destination address (display + change-detection only). */
  email: string;
  provider: (typeof REMINDER_PROVIDERS)[number];
}

export const REMINDER_PROVIDERS = ['google-drive', 'dropbox', 'github'] as const;

/** Merge and migration must drop every row with a listed root id, whatever its clocks say. */
export interface ErasedRows {
  /** Every erase from this epoch up to `meta.eraseEpoch` listed its ids;
   *  `eraseEpoch + 1` claims nothing. */
  fromEpoch: number;
  /** The root id of every row an erase removed, sorted and unique. */
  ids: string[];
}

export interface FileDocument {
  id: string;
  title: string;
  type: DocumentType;
  date: string | null;      // YYYY-MM-DD
  fileRef: string;          // relative path, e.g. 'documents/doc_1.pdf'; '' if text-only
  contentHash: string;      // 'sha256-...' names the blob and detects corruption. Empty if text-only.
  mimeType: string;         // '' if text-only
  extractedText: string;
  addedAt: string;          // ISO 8601
  metadata?: Record<string, unknown>; // LLM extraction metadata
  sourceFileName?: string | null;
  /** Never hard-remove a document on deletion or union merge resurrects it.
   *  Keep tombstones forever. Reads filter them out and merge ORs the flag. */
  deleted?: boolean;
}

export interface RecommendationSnapshot {
  date: string;             // YYYY-MM-DD
  suggestions: Suggestion[];
}

/** One file per Health Roadmap folder in the user's cloud. Brad's servers never store this file. */
export interface RoadmapFile {
  schemaVersion: number;
  meta: RoadmapFileMeta;
  profile: RoadmapProfile;
  measurements: FileMeasurement[];          // append-only; vitals only (weight, waist, blood pressures)
  medications: FileMedication[];            // keyed by medicationKey
  medicationHistory: FileMedication[];
  medicationRecords: FileMedicationRecord[];
  medicationDecisions: FileMedicationDecision[];
  supplements: FileSupplement[];            // keyed by supplementKey
  supplementHistory: FileSupplement[];
  screenings: FileScreenings;
  screeningHistory: FileScreeningTest[];
  // Measurement and lab corrections add a row and mark the prior row entered-in-error.
  labValues: FileLabValue[];
  documents: FileDocument[];
  reminderPreferences: FileReminderPreference[]; // keyed by category
  recommendationSnapshots: RecommendationSnapshot[];
  reminderOptIn?: FileReminderOptIn | undefined;
  erasedRows?: ErasedRows;
}

type RecordArray = { [K in keyof RoadmapFile]-?: RoadmapFile[K] extends readonly unknown[] ? K : never }[keyof RoadmapFile];

/** Append-only rows have ids. Never remove them outside an erase. Current rows have ids and are replaced by key.
 *  Whole arrays have no row ids and merge as a unit. Key order is the shape gate's check order. */
const RECORD_ARRAYS = {
  measurements: 'appended',
  labValues: 'appended',
  medications: 'current',
  supplements: 'current',
  documents: 'appended',
  medicationHistory: 'appended',
  supplementHistory: 'appended',
  screeningHistory: 'appended',
  medicationRecords: 'appended',
  medicationDecisions: 'appended',
  reminderPreferences: 'whole',
  recommendationSnapshots: 'whole',
} as const satisfies Record<RecordArray, 'appended' | 'current' | 'whole'>;

export type RowArray = { [K in RecordArray]: (typeof RECORD_ARRAYS)[K] extends 'whole' ? never : K }[RecordArray];
const arraysOf = (kinds: readonly string[]) =>
  (Object.keys(RECORD_ARRAYS) as RecordArray[]).filter((key) => kinds.includes(RECORD_ARRAYS[key])) as RowArray[];
export const ROW_ARRAYS: readonly RowArray[] = arraysOf(['appended', 'current']);
export const APPEND_ONLY_ARRAYS: readonly RowArray[] = arraysOf(['appended']);

export function createEmptyFile(opts: { deviceId: string; now: string }): RoadmapFile {
  return {
    schemaVersion: BASE_SCHEMA_VERSION,
    meta: {
      createdAt: opts.now,
      updatedAt: opts.now,
      lastDeviceId: opts.deviceId,
      lamport: 0,
    },
    profile: { updatedAt: opts.now, lamport: 0 },
    measurements: [],
    medications: [],
    medicationHistory: [],
    medicationRecords: [],
    medicationDecisions: [],
    supplements: [],
    supplementHistory: [],
    screenings: { updatedAt: opts.now, lamport: 0 },
    screeningHistory: [],
    labValues: [],
    documents: [],
    reminderPreferences: [],
    recommendationSnapshots: [],
  };
}

export function createMeasurement(
  fields: Pick<FileMeasurement, 'id' | 'metricType' | 'value' | 'recordedAt' | 'createdAt'> &
    Partial<Pick<FileMeasurement, 'source' | 'status' | 'correctsId' | 'externalId' | 'comparator'>>,
): FileMeasurement {
  return {
    source: 'manual',
    status: 'active',
    correctsId: null,
    externalId: null,
    ...fields,
  };
}

export function createLabValue(
  fields: Pick<FileLabValue, 'id' | 'metricName' | 'value' | 'unit' | 'recordedAt' | 'createdAt'> &
    Partial<Pick<FileLabValue, 'referenceLow' | 'referenceHigh' | 'source' | 'status' | 'correctsId' | 'externalId' | 'comparator'>>,
): FileLabValue {
  return {
    referenceLow: null,
    referenceHigh: null,
    source: 'manual',
    status: 'active',
    correctsId: null,
    ...fields,
  };
}

/** Deterministic recursive key-sorted JSON; used as merge's final tiebreak so devices converge identically.
 *  `drop` omits keys at every depth. */
export function stableStringify(value: unknown, drop?: ReadonlySet<string>): string {
  return JSON.stringify(sortKeys(value, drop));
}

function sortKeys(value: unknown, drop?: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((item) => sortKeys(item, drop));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      if (!drop?.has(key)) out[key] = sortKeys((value as Record<string, unknown>)[key], drop);
    }
    return out;
  }
  return value;
}
