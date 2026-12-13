/**
 * The Health Roadmap v2 file schema — the single JSON document that lives in
 * the USER's own cloud (Google Drive / Dropbox / GitHub / self-host).
 *
 * This is the local-first replacement for the Supabase tables. Brad's servers
 * never store this. See `docs/architecture-v2/client-architecture.md`
 * ("The `RoadmapFile`" and "Merge & conflict model") for the schema and the
 * merge/conflict model.
 *
 * Design rules (from the decision record):
 *  - All clinical values in SI canonical units, exactly as today.
 *  - Human-readable internal keys in the file (`sex: 'male'`, `metricType: 'ldl'`),
 *    NOT the DB-encoded integers — a `coding` map (added in Phase 0+) produces
 *    FHIR on demand without bloating the file.
 *  - Append-only arrays (measurements, labValues, *History, documents) are never
 *    mutated or hard-deleted; corrections add a row and flip the prior row to
 *    `entered-in-error`.
 *  - Mutable current-state objects (profile, screenings, medications, supplements,
 *    reminderPreferences) carry `updatedAt` + a `lamport` counter so merge is
 *    last-write-wins: the newer edit by clock time, the counter on a tie
 *    (US-10 AC8).
 *    Profile and screenings also stamp each field (`fieldStamps`), so they
 *    merge field by field.
 */
import type { AlcoholAnswer, Suggestion, ScreeningInputs } from './types';
import type { MeasurementSource, MeasurementStatus, DocumentType } from './validation';
import { UNIT_DEFS, type LpaUnit } from './units';
import type { FileMedicationDecision, FileMedicationRecord } from './medication-record';
import type { Comparator } from './lab-limits';
export type { FileMedicationDecision, FileMedicationRecord } from './medication-record';

/** A file no erase has listed rows in. New files start here, and stay here
 *  until an erase lists what it removed (US-09 AC23). */
export const BASE_SCHEMA_VERSION = 1;

/** A file carrying `erasedRows`, so a reader from before the list refuses the
 *  file and can neither shrink the list nor erase without listing (US-09 AC23). */
export const ERASED_ROWS_SCHEMA_VERSION = 2;

/** A file holding a core blood row (`core: true` in `labValues`, any status).
 *  A reader from before US-66 slots a core creatinine and a "Creatinine" lab
 *  row together and flips one for good, so it must refuse the file (US-66 AC15). */
export const CORE_ROWS_SCHEMA_VERSION = 3;

/** A file holding a `screeningHistory` row (any status). A reader from before
 *  the array keeps it as an unknown key, and its save can put back a stale
 *  copy over newer rows, so it must refuse the file. */
export const SCREENING_HISTORY_SCHEMA_VERSION = 4;

/** Earlier writers would overwrite provider versions or choices on conflict. */
export const MEDICATION_RECORDS_SCHEMA_VERSION = 5;

/** The highest version this app reads. Bump only when the on-disk shape
 *  changes in a way an older reader would damage. */
export const CURRENT_SCHEMA_VERSION = 5;

/**
 * The version a file is stamped with (US-66 AC15): its stated version as an
 * integer in [1, CURRENT], raised to 2 when it carries `erasedRows` or opt-in
 * `tokens` rows, to 3 when it holds a core row, to 4 when it holds a
 * `screeningHistory` row and to 5 for provider versions or decisions. Never lowers a version.
 * Every migrate, merge, erase and edit stamps through it, so no writer saves a
 * core row below 3. The `tokens` floor (US-17 AC19): readers from before
 * 2 Oct 2026 strip only the opt-in's own `token` from what an agent sees;
 * version 2 arrived on 20 Oct, so every reader from before 20 Oct refuses a
 * file with `tokens`.
 */
export function recordSchemaVersion(file: {
  schemaVersion?: unknown; erasedRows?: unknown; labValues?: readonly unknown[]; reminderOptIn?: { tokens?: readonly unknown[] };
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

/** Sync bookkeeping carried on every mutable record so merge can pick a winner. */
export interface SyncStamp {
  /** ISO 8601 wall-clock of the last write: the primary merge key (US-10 AC8). */
  updatedAt: string;
  /**
   * Counter at write time, one past the stamp the write replaced: breaks a
   * tie in time. Optional so migrated/legacy rows without it still compare
   * (treated as 0).
   */
  lamport?: number;
}

/** Top-level sync state for the whole file. */
export interface RoadmapFileMeta {
  createdAt: string;      // ISO — earliest creation across devices
  updatedAt: string;      // ISO — last write to the file
  lastDeviceId: string;   // device that produced this revision
  lamport: number;        // file-level logical clock (monotonic per device)
  /**
   * "Delete All My Data" counter. A file with a HIGHER epoch wins a merge;
   * the losing copy keeps the rows no erase listed (`erasedRows`, US-09 AC23),
   * or, past an erase that listed nothing, only the measurements, lab values
   * and documents it created at or after the winner's `erasedAt` (AC20) —
   * without the gate, the merge's never-lose-data union semantics would
   * resurrect deleted records from any other copy. Optional: absent
   * (pre-epoch files) reads as 0.
   */
  eraseEpoch?: number;
  /**
   * ISO 8601, UTC — when the latest erase happened, by the eraser's clock
   * floored 1 ms past the last write it saw (US-09 AC20). Stamped with every
   * `eraseEpoch` bump and compared as an instant. Read only past an erase that
   * listed nothing (US-09 AC23): a losing copy's measurements, lab values and
   * documents created at or after it survive the gate; absent (an erase from
   * before it existed) the gate drops them all.
   */
  erasedAt?: string;
}

/**
 * A singleton that merges field by field (US-10 AC6). Its own stamp is its
 * newest write; `fieldStamps` says when each field was written, keyed by field
 * name. `stampFields` (merge.ts) writes them and `mergeFiles` reads them.
 * Files written before 2026-09-25 have none, and then every field the object
 * holds carries its own stamp.
 */
export interface FieldStamped extends SyncStamp {
  fieldStamps?: Record<string, SyncStamp>;
}

/** Demographics + preferences (was the `profiles` row + a localStorage override). */
export interface RoadmapProfile extends FieldStamped {
  sex?: 'male' | 'female';
  birthYear?: number;
  birthMonth?: number;
  heightCm?: number;
  unitSystem?: 'si' | 'conventional';
  /** Per-metric display-unit overrides (was localStorage-only `health_roadmap_unit_overrides`). */
  unitOverrides?: Record<string, 'si' | 'conventional'>;
  /** The unit the user last chose for Lp(a)'s field (US-05 AC2). Absent: US units give mg/dL, any other nmol/L. */
  lpaUnit?: LpaUnit;
  /**
   * Shopify-surface lead step: true once the user has submitted their email at
   * "Get Your Personalized Plan" (→ Klaviyo). Monotonic (only ever set true).
   * When set, the widget hides the email-capture box and shows a "Save as PDF"
   * button instead, so returning users aren't re-asked for their email.
   */
  reportEmailCaptured?: boolean;
  /**
   * The answer to "Do you drink alcohol?" (US-60). Absent: never answered.
   * null: answered, then cleared with "Not answered" (a stamped clear, as
   * US-10 AC9 clears any profile field). The plan drops `reduce-alcohol` for 'none'.
   */
  alcohol?: AlcoholAnswer | null;
}

/** One immutable measurement row. */
export interface FileMeasurement {
  id: string;
  metricType: string;       // MetricTypeValue
  value: number;            // SI canonical unit
  recordedAt: string;       // ISO 8601 — the slot key (by day) with metricType
  createdAt: string;        // ISO 8601 — within-slot recency tiebreak
  source: MeasurementSource;
  status: MeasurementStatus; // 'active' | 'entered-in-error'
  correctsId: string | null; // id of the row this one corrects
  externalId: string | null; // e.g. HealthKit sample UUID (dedup)
  /** A result printed as a limit (US-12 AC20, FHIR Quantity.comparator):
   *  `value` is the printed bound. Absent: an exact value. Only a lab upload sets it. */
  comparator?: Comparator;
}

/**
 * The nine blood tests the plan reads, each in the one unit a core row holds
 * (US-66 AC1). Pinned by a test: a changed string would make two builds move
 * the same row differently, so it needs a schema bump.
 */
export const CORE_BLOOD_UNITS: Readonly<Record<string, string>> = Object.fromEntries(
  (['hba1c', 'creatinine', 'psa', 'apob', 'ldl', 'total_cholesterol', 'hdl', 'triglycerides', 'lpa'] as const)
    .map((metric) => [metric, UNIT_DEFS[metric].canonical]),
);

/**
 * One blood test, append-only (US-66). A catalogued or unknown test keeps its
 * own name; a core value carries `core: true`, its core key as `metricName`
 * and the `CORE_BLOOD_UNITS` unit.
 */
export interface FileLabValue {
  id: string;
  metricName: string;       // free-form, e.g. 'ferritin'
  value: number;
  unit: string;             // the catalogue's SI unit for a catalogued test; as reported for one it does not know
  referenceLow: number | null;
  referenceHigh: number | null;
  recordedAt: string;       // ISO 8601 — slot key (by day) with metricName
  createdAt: string;
  source: MeasurementSource;
  status: MeasurementStatus;
  correctsId: string | null;
  /** The originating system's identity and version, `identity#version` (US-72 AC5); absent on rows before it. */
  externalId?: string | null;
  /** Set only by a core write path, after conversion and the range check: never inferred from the name (US-66 AC1). */
  core?: true;
  /** As on `FileMeasurement`: `value` is the printed bound. */
  comparator?: Comparator;
}

/**
 * How a medication/supplement history row differs from the state before it
 * (mirrors v1's `medication_history.change_type`). Recorded at WRITE time —
 * deriving it at read time from id-union-merged rows would mislabel under
 * cross-device clock skew.
 */
export type HistoryChangeType = 'started' | 'stopped' | 'dose_changed' | 'switched';

/** Current state of one medication slot (keyed by medicationKey). FHIR-compatible. */
export interface FileMedication extends SyncStamp {
  id: string;
  medicationKey: string;    // MEDICATION_KEYS, e.g. 'statin'
  drugName: string;         // e.g. 'atorvastatin', 'yes', 'not_yet'
  doseValue: number | null;
  doseUnit: string | null;
  /** Only on `medicationHistory` rows (appended per change); absent on current-state rows. */
  changeType?: HistoryChangeType;
}

/** Current state of one supplement (keyed by supplementKey). */
export interface FileSupplement extends SyncStamp {
  id: string;
  supplementKey: string;
  supplementName: string;
  doseValue: number | null;
  doseUnit: string | null;
  status: 'active' | 'stopped';
  startedAt: string;
  /** Only on `supplementHistory` rows (appended per change); absent on current-state rows. */
  changeType?: HistoryChangeType;
}

/** Flat screening workflow object (the `screenings` table flattened) + sync stamps. */
export type FileScreenings = ScreeningInputs & FieldStamped;

/** The screenings a test history is kept for: the ones with a method and a date (screening-rules.ts ids). */
export const SCREENING_TEST_IDS = ['colorectal', 'breast', 'cervical', 'lung', 'prostate', 'dexa'] as const;
export type ScreeningTestId = (typeof SCREENING_TEST_IDS)[number];

/**
 * One screening test, append-only (screening-history.ts). The scalars in
 * `screenings` stay the current answer the plan reads; these rows are the
 * list of tests over time. Slot key: (screening, method, date), at most one
 * active row per slot. A changed result is a correction: a new row with
 * `correctsId`, the old one flipped to `entered-in-error` (sticky).
 */
export interface FileScreeningTest {
  id: string;
  screening: ScreeningTestId;
  method: string;           // the screening's choice option value, e.g. 'fit_annual'
  date: string;             // YYYY-MM, as the `*_last_date` scalars hold it
  result: string | null;    // the screening's result option value; null when none was given
  createdAt: string;        // ISO 8601 write time: within-slot recency, and the erase gate's stamp
  status: MeasurementStatus;
  correctsId: string | null;
}

/** One reminder-category preference (keyed by category). */
export interface FileReminderPreference extends SyncStamp {
  category: string;         // ReminderCategory
  enabled: boolean;
}

/**
 * The user's email-reminder opt-in (§10 of the decision record).
 * The capability token lives HERE — in the user's own cloud file — so it
 * follows them across devices; the server also stores it to power the unsubscribe link. Cancellation
 * flips `status` rather than deleting the object, so last-write-wins merge
 * propagates the cancel to every device (an absent field can't win a merge).
 */
export interface FileReminderOptIn extends ReminderTokenRow {
  /** The newest row of every other token this record has held, sorted by
   *  token; absent when there is none (US-17 AC19, reminder-rows.ts). */
  tokens?: ReminderTokenRow[];
}

/** One token's opt-in row: the object's own fields and stamp, no `tokens`. */
export interface ReminderTokenRow extends SyncStamp {
  status: 'active' | 'cancelled';
  /** Opaque server-issued capability token — manages ONLY the reminder schedule. */
  token: string;
  /** Provider-verified destination address (display + change-detection only). */
  email: string;
  provider: (typeof REMINDER_PROVIDERS)[number];
}

/** The clouds an opt-in names: the only providers a reminders writer stores. */
export const REMINDER_PROVIDERS = ['google-drive', 'dropbox', 'github'] as const;

/**
 * What the erases removed, by row (US-09 AC23). The merge and `migrate` drop
 * every row whose root id (`rootIdOf`, merge.ts) is listed, so an erased row
 * never comes back, whatever its clocks say.
 */
export interface ErasedRows {
  /** Every erase from this epoch up to `meta.eraseEpoch` listed its ids;
   *  `eraseEpoch + 1` claims nothing. */
  fromEpoch: number;
  /** The root id of every row an erase removed, sorted and unique. */
  ids: string[];
}

/** Metadata for an uploaded document; the bytes live next to the JSON in `documents/`. */
export interface FileDocument {
  id: string;
  title: string;
  type: DocumentType;
  date: string | null;      // YYYY-MM-DD
  fileRef: string;          // path relative to the folder, e.g. 'documents/doc_1.pdf' ('' if text-only)
  contentHash: string;      // 'sha256-...' — names the blob + detects corruption ('' if text-only)
  mimeType: string;         // '' if text-only
  extractedText: string;    // kept so history/chatbot search survives without Supabase
  addedAt: string;          // ISO
  metadata?: Record<string, unknown>; // LLM extraction metadata
  sourceFileName?: string | null;     // original upload filename
  /**
   * Tombstone — a hard-removed row would RESURRECT from any other copy via the
   * union merge, so deletion flips this instead (kept forever; reads filter it;
   * merge ORs it so a delete seen by one device is never undone by another).
   */
  deleted?: boolean;
}

/** A point-in-time snapshot of "what was I advised" (decision record §9). */
export interface RecommendationSnapshot {
  date: string;             // YYYY-MM-DD
  suggestions: Suggestion[];
}

/** The complete user record — one per `Health Roadmap` folder. */
export interface RoadmapFile {
  schemaVersion: number;
  meta: RoadmapFileMeta;
  profile: RoadmapProfile;
  measurements: FileMeasurement[];          // append-only; vitals only (US-66): weight, waist, both blood pressures
  medications: FileMedication[];            // current state, keyed by medicationKey
  medicationHistory: FileMedication[];      // append-only log
  medicationRecords: FileMedicationRecord[];
  medicationDecisions: FileMedicationDecision[];
  supplements: FileSupplement[];            // current state, keyed by supplementKey
  supplementHistory: FileSupplement[];      // append-only log
  screenings: FileScreenings;               // current state (singleton)
  screeningHistory: FileScreeningTest[];    // append-only; one row per screening test recorded
  labValues: FileLabValue[];                // append-only; every blood test, core ones flagged (US-66)
  documents: FileDocument[];                // metadata; bytes in documents/
  reminderPreferences: FileReminderPreference[]; // current state, keyed by category
  recommendationSnapshots: RecommendationSnapshot[];
  /** Email-reminder opt-in (optional — absent until the user opts in). */
  reminderOptIn?: FileReminderOptIn;
  /** The rows the erases removed (optional — absent until an erase lists them). */
  erasedRows?: ErasedRows;
}

type RecordArray = { [K in keyof RoadmapFile]-?: RoadmapFile[K] extends readonly unknown[] ? K : never }[keyof RoadmapFile];

/**
 * Every array in the record, and how its rows are kept (lead A1-3): the one
 * list the shape gate, the readers' row tests, the merge's row stamps and the
 * verify-after-write derive theirs from. A new array is classified here or the
 * typecheck fails. `appended`: rows are only ever added, each with an id;
 * `current`: id-carrying rows of current state, keyed and replaced; `whole`:
 * no ids, taken whole by the merge. Key order is the shape gate's check order.
 */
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

/** The arrays a record keeps id-carrying rows in. */
export type RowArray = { [K in RecordArray]: (typeof RECORD_ARRAYS)[K] extends 'whole' ? never : K }[RecordArray];
const arraysOf = (kinds: readonly string[]) =>
  (Object.keys(RECORD_ARRAYS) as RecordArray[]).filter((key) => kinds.includes(RECORD_ARRAYS[key])) as RowArray[];
export const ROW_ARRAYS: readonly RowArray[] = arraysOf(['appended', 'current']);
/** The row arrays whose rows are never removed or rewritten. */
export const APPEND_ONLY_ARRAYS: readonly RowArray[] = arraysOf(['appended']);

/** Create a brand-new, empty record for a first-time user. */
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

/**
 * Build a FileMeasurement row with the standard defaults (manual/active/no
 * correction). Callers supply the identifying fields; the audit defaults are
 * filled in. Used by the app's save path and the dev/test harnesses so the
 * row shape lives in one place.
 */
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

/** The lab-value twin of `createMeasurement`: one row shape for every writer. */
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

/**
 * Deterministic JSON stringify (object keys sorted recursively). Used as the
 * final, content-based tiebreak in merge so two devices converge identically.
 * `drop` names keys to leave out at every depth (the widget compares records
 * without their clocks).
 */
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
