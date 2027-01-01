import { foldLegacyCoreRows, moveBloodMeasurements } from './blood-tests';
import { canonicalLabRow, resolveLabCatalogEntry } from './lab-catalog';
import { isCalendarDay, isClinicalDay } from './measurement-history';
import { MAX_COUNTER, stampInstant, withoutListed } from './merge';
import { unionSlotRows } from './merge-rows';
import {
  BASE_SCHEMA_VERSION,
  CURRENT_SCHEMA_VERSION,
  createEmptyFile,
  recordSchemaVersion,
  REMINDER_PROVIDERS,
  type ErasedRows,
  type FileLabValue,
  type FileMeasurement,
  type RoadmapFile,
} from './roadmap-file';

// Callers must block writes on a newer schema or risk corrupting newer data.
export class SchemaTooNewError extends Error {
  constructor(public fileVersion: number, public appVersion: number) {
    super(
      `Health by Dr Brad file is schema v${fileVersion}, but this app only understands v${appVersion}. ` +
        `Update the app before writing, or your newer data could be lost.`,
    );
    this.name = 'SchemaTooNewError';
  }
}

// Check untrusted cloud data for a record shape and schemaVersion before migration.
// Arrays and malformed objects can become blank records and wipe existing data on write.
export class RecordShapeError extends Error {
  constructor(readonly detail: string) {
    super(`Not a health-roadmap.json — ${detail}`);
    this.name = 'RecordShapeError';
  }
}

export function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

// Merge must stay within this ceiling when advancing the Lamport counter.
export { MAX_COUNTER } from './merge';

// Preserve the precision of valid UTC stamps ending in Z.
function isoOr(value: unknown, fallback: string): string {
  if (!isStamp(value)) return fallback;
  return /^[^a-z]*Z$/.test(value) ? value : new Date(stampInstant(value)).toISOString();
}

// Compare instants so offsets cannot reorder writes.
function after(a: string, b: string): boolean {
  const [ta, tb] = [stampInstant(a), stampInstant(b)];
  return Number.isNaN(ta) || Number.isNaN(tb) ? a > b : ta > tb;
}

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

// Accepts Postgres text timestamps (space separator, hour-only offset) from imported files.
// Space-separated stamps need a zone. stampInstant rejects hour-only offsets after T.
const STAMP = /^\d{4}-\d{2}-\d{2}([Tt]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-](0\d|1[0-4])(:?[0-5]\d)?)?| \d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-](0\d|1[0-4])(:?[0-5]\d)?))?$/;

// Date.parse alone accepts trailing junk and rolls over invalid dates like 2026-02-30.
function isStamp(value: unknown): value is string {
  return typeof value === 'string' && STAMP.test(value) && isCalendarDay(value.slice(0, 10))
    && !Number.isNaN(stampInstant(value));
}

// Never give damaged bytes the reader's time. Only known clock fields participate.
function recoveredClock(raw: Record<string, unknown>): string {
  const stamps: unknown[] = [];
  for (const key of ['profile', 'screenings', 'reminderOptIn']) {
    const row = raw[key];
    if (!isObject(row)) continue;
    stamps.push(row.updatedAt);
    if (key === 'reminderOptIn') {
      for (const nested of Array.isArray(row.tokens) ? row.tokens : []) if (isTokenRow(nested)) stamps.push(nested.updatedAt);
    } else if (isObject(row.fieldStamps)) {
      for (const stamp of Object.values(row.fieldStamps)) {
        if (isObject(stamp)) stamps.push(stamp.updatedAt);
      }
    }
  }
  for (const [key, clock] of [
    ['measurements', 'createdAt'], ['labValues', 'createdAt'], ['documents', 'addedAt'],
    ['medications', 'updatedAt'], ['medicationHistory', 'updatedAt'],
    ['supplements', 'updatedAt'], ['supplementHistory', 'updatedAt'], ['reminderPreferences', 'updatedAt'],
    ['screeningHistory', 'createdAt'], ['medicationRecords', 'createdAt'], ['medicationDecisions', 'createdAt'],
  ] satisfies [string, string][]) {
    for (const row of asArray(raw[key])) {
      if (isObject(row)) stamps.push(row[clock]);
    }
  }
  let latest = '1970-01-01T00:00:00.000Z';
  for (const stamp of stamps) {
    if (isStamp(stamp) && after(stamp, latest)) latest = new Date(stampInstant(stamp)).toISOString();
  }
  return latest;
}

// A bad eraseEpoch can discard a whole side of a merge.
export function counterOf(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return Math.min(Math.floor(value), MAX_COUNTER);
}

// Bad writer clocks can freeze a value. Clamp to the file's own clocks.
// Using the reader's time can fork the file across devices.
function sanitizeStamp<T>(row: T, anchor: string): T {
  if (!isObject(row)) return row;
  const lamport = counterOf(row.lamport, 0);
  const clamped = 'lamport' in row && lamport !== row.lamport;
  // Validate first. String order can promote a non-date to the anchor.
  const known = isStamp(row.updatedAt);
  const future = known && after(row.updatedAt as string, anchor);
  // Replace invalid updatedAt with "" so tied-lamport merge stays symmetric and sorts below ISO stamps.
  // Absent updatedAt stays absent for present-beats-absent ordering.
  const mistyped = 'updatedAt' in row && !known && row.updatedAt !== '';
  if (!clamped && !future && !mistyped) return row;
  return {
    ...row,
    ...(clamped ? { lamport } : null),
    ...(future ? { updatedAt: anchor } : null),
    ...(mistyped ? { updatedAt: '' } : null),
  } as T;
}

function isTokenRow(row: unknown): row is Record<string, unknown> {
  return isObject(row) && typeof row.token === 'string' && row.token !== ''
    && (row.status === 'active' || row.status === 'cancelled') && typeof row.email === 'string'
    && (REMINDER_PROVIDERS as readonly unknown[]).includes(row.provider);
}

function optInOf(optIn: Record<string, unknown>, anchor: string): Record<string, unknown> {
  const { tokens, ...own } = optIn;
  const rows = (Array.isArray(tokens) ? tokens : [])
    .filter(isTokenRow)
    .map(({ tokens: _nested, ...row }) => sanitizeStamp('updatedAt' in row ? row : { ...row, updatedAt: '' }, anchor));
  return { ...sanitizeStamp(own, anchor), ...(rows.length > 0 ? { tokens: rows } : null) };
}

// Appended to the original id so every device derives the same id for merge.
const SI_SUFFIX = '#si';

// Never edit clinical values in place. Append a correction only for a change of scale.
// A same-scale spelling already holds the right number.
function withSiCorrections(rows: FileLabValue[]): FileLabValue[] {
  let corrected = false;
  const out = rows.flatMap((row): FileLabValue[] => {
    if (row.status !== 'active' || typeof row.value !== 'number' || typeof row.unit !== 'string') return [row];
    const entry = resolveLabCatalogEntry(row.metricName);
    const si = entry && canonicalLabRow(entry, row);
    if (!si || si.factor === 1) return [row];
    corrected = true;
    return [
      { ...row, status: 'entered-in-error' },
      { ...row, ...si.stored, id: `${row.id}${SI_SUFFIX}`, status: 'active', correctsId: row.id },
    ];
  });
  return corrected ? out : rows;
}

// The same id can occur in both arrays. Readers must never see two lab rows under one id.
function withUniqueIds(rows: FileLabValue[]): FileLabValue[] {
  return new Set(rows.map((row) => row.id)).size === rows.length ? rows : unionSlotRows(rows);
}

// Drop malformed erase lists whole so merge falls back to the stricter rule (erase listed nothing).
function erasedRowsOf(value: unknown, eraseEpoch: number): ErasedRows | undefined {
  if (!isObject(value) || !Array.isArray(value.ids) || !value.ids.every((id) => typeof id === 'string')) return undefined;
  const { fromEpoch } = value;
  return Number.isInteger(fromEpoch) && (fromEpoch as number) >= 1 && (fromEpoch as number) <= eraseEpoch + 1
    ? { fromEpoch: fromEpoch as number, ids: value.ids as string[] }
    : undefined;
}

export function migrateFile(
  raw: unknown,
  opts: { deviceId: string; now: string },
): RoadmapFile {
  if (!isObject(raw)) {
    return createEmptyFile(opts);
  }

  const version = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : BASE_SCHEMA_VERSION;

  if (version > CURRENT_SCHEMA_VERSION) {
    throw new SchemaTooNewError(version, CURRENT_SCHEMA_VERSION);
  }

  const base = createEmptyFile(opts);
  const rawMeta = isObject(raw.meta) ? raw.meta : {};

  // An old but valid anchor can rewind mutable clocks.
  const fallback = isStamp(rawMeta.createdAt) || isStamp(rawMeta.updatedAt) ? '' : recoveredClock(raw);
  // Preserve unknown meta fields. Losing eraseEpoch lets stale devices resurrect erased data.
  const meta = {
    ...rawMeta,
    createdAt: isoOr(rawMeta.createdAt, isoOr(rawMeta.updatedAt, fallback)),
    updatedAt: isoOr(rawMeta.updatedAt, isoOr(rawMeta.createdAt, fallback)),
    lastDeviceId: typeof rawMeta.lastDeviceId === 'string' ? rawMeta.lastDeviceId : base.meta.lastDeviceId,
    lamport: counterOf(rawMeta.lamport, base.meta.lamport),
    eraseEpoch: rawMeta.eraseEpoch === undefined
      ? base.meta.eraseEpoch
      : counterOf(rawMeta.eraseEpoch, 0),
  };
  // Drop invalid erasedAt so the erase gate falls back to keeping none of the losing side.
  if ('erasedAt' in meta) {
    const at = meta.erasedAt;
    const ok = isStamp(at) && ISO_DATE_TIME.test(at);
    if (ok) meta.erasedAt = new Date(at).toISOString();
    else delete meta.erasedAt;
  }
  // Never clamp measurement or lab createdAt or document addedAt. Rewriting them
  // forks rows on merge and can prevent a deletion from reaching every copy.
  const anchor = after(meta.createdAt, meta.updatedAt) ? meta.createdAt : meta.updatedAt;
  // A null row can break every save, including the local mirror.
  // Dropped rows are absent on the next save. Only id-bearing arrays require ids.
  const rowsOf = <T>(rows: unknown): T[] => asArray<T>(rows).filter((r) => isObject(r));
  const idRowsOf = <T>(rows: unknown): T[] => rowsOf<T>(rows)
    .filter((r) => isObject(r) && typeof r.id === 'string' && r.id.length > 0);
  const stamped = <T>(rows: unknown): T[] => rowsOf<T>(rows).map((r) => sanitizeStamp(r, anchor));
  // Never invent a clinical day or change the timestamp or zone. That can move a row to another slot.
  const dated = <T extends { recordedAt: string }>(rows: unknown): T[] => idRowsOf<T>(rows)
    .filter((r) => isClinicalDay(r.recordedAt));
  // "" means unknown time. Migration time could let an unstamped write beat a real edit.
  // Without a field stamp, the field uses the object's stamp.
  const singleton = (value: unknown) => {
    const { fieldStamps, ...rest } = isObject(value) ? value : {};
    const clocks = Object.entries(isObject(fieldStamps) ? fieldStamps : {})
      .filter((entry): entry is [string, Record<string, unknown>] => isObject(entry[1]))
      .map(([field, s]) => [field, sanitizeStamp({ lamport: s.lamport, updatedAt: s.updatedAt }, anchor)]);
    return {
      ...sanitizeStamp({ updatedAt: '', ...rest }, anchor),
      ...(clocks.length > 0 ? { fieldStamps: Object.fromEntries(clocks) } : null),
    };
  };

  const erasedRows = erasedRowsOf(raw.erasedRows, meta.eraseEpoch ?? 0);
  const { erasedRows: _unchecked, ...rest } = raw;
  const blood = moveBloodMeasurements(dated<FileMeasurement>(raw.measurements), dated<FileLabValue>(raw.labValues));
  // Spread rest first so unknown top-level fields from newer versions survive.
  const file = {
    ...rest,
    schemaVersion: version,
    ...(erasedRows ? { erasedRows } : null),
    meta,
    profile: singleton(raw.profile),
    measurements: blood.measurements,
    medications: stamped(idRowsOf(raw.medications)),
    medicationRecords: idRowsOf(raw.medicationRecords),
    medicationDecisions: idRowsOf(raw.medicationDecisions),
    medicationHistory: stamped(idRowsOf(raw.medicationHistory)),
    supplements: stamped(idRowsOf(raw.supplements)),
    supplementHistory: stamped(idRowsOf(raw.supplementHistory)),
    screenings: singleton(raw.screenings),
    // Screening createdAt is content identity. Never clamp it.
    screeningHistory: idRowsOf(raw.screeningHistory),
    labValues: foldLegacyCoreRows(withSiCorrections(withUniqueIds(blood.labValues))),
    documents: idRowsOf(raw.documents),
    reminderPreferences: stamped(raw.reminderPreferences),
    recommendationSnapshots: rowsOf(raw.recommendationSnapshots),
    // Keep absence distinct so a cancellation wins over an absent opt-in.
    ...(isObject(raw.reminderOptIn) ? { reminderOptIn: optInOf(raw.reminderOptIn, anchor) } : null),
  } as RoadmapFile;
  // Every reader must drop listed rows before exposing the record.
  const kept = withoutListed(file, new Set(erasedRows?.ids));
  // Version the transformed record so readers that cannot honour the erase list refuse it.
  return { ...kept, schemaVersion: recordSchemaVersion(kept) };
}
