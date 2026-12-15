/**
 * Reading a RoadmapFile from the user's cloud is an untrusted boundary: the
 * bytes may be a different schema version, a partial/corrupt write, or a file
 * written by a NEWER app version on another device. `migrate.ts` is the single
 * gate that turns raw parsed JSON into a safe, fully-formed `RoadmapFile`.
 *
 * Forward-compat rules (implementation plan §15 H7):
 *  1. NEVER strip unknown fields — an older app must round-trip fields a newer
 *     app added. We achieve this by spreading the raw object first, then filling
 *     in only the known/required shape; extras survive to the next write.
 *  2. If the file's schemaVersion is NEWER than this app understands, refuse to
 *     migrate (the caller must gate writes — "please update the app") rather
 *     than silently downgrading and corrupting newer data.
 *
 * There is intentionally NO back-compat migration *layer* at v1 (the schema is
 * built clean). Add a `case` per version here only if the shape ever changes.
 *
 * The boundary is also where a SECOND WRITER is contained (see merge.ts's
 * threat model): the user hand-editing their own file, or an AI agent with
 * filesystem tools. Their clocks are sanitised here — counters to finite
 * in-range integers, mutable row timestamps to no later than the file's own
 * last write — so a bad value cannot freeze an LWW record or make the eraseEpoch
 * gate discard a whole side of the merge. Immutable measurement/lab `createdAt`
 * and document `addedAt` are content identity and must never be clamped.
 *
 * Metadata uses the row stamp grammar. One valid stamp recovers its companion;
 * with neither valid, the latest valid stored row clock (or epoch) recovers both.
 * Recovery never reads the reader's time. An ancient but valid anchor can still
 * rewind mutable ordering clocks, but cannot fork immutable content identities.
 */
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

/** Thrown when a file was written by a newer app version than this one. */
export class SchemaTooNewError extends Error {
  constructor(public fileVersion: number, public appVersion: number) {
    super(
      `Health by Dr Brad file is schema v${fileVersion}, but this app only understands v${appVersion}. ` +
        `Update the app before writing, or your newer data could be lost.`,
    );
    this.name = 'SchemaTooNewError';
  }
}

/**
 * Thrown when the bytes are a record's neighbours rather than a record: a JSON
 * array, a bare string, an object with no `schemaVersion`, or one that carries
 * a `schemaVersion` and junk where its rows belong. `migrateFile` would turn
 * any of them into a BLANK record — right for a first run, a catastrophe for a
 * write — so the document spec refuses them before they reach it.
 */
export class RecordShapeError extends Error {
  constructor(readonly detail: string) {
    super(`Not a health-roadmap.json — ${detail}`);
    this.name = 'RecordShapeError';
  }
}

/** Guard for the untrusted-JSON boundary — shared by every synced-file migrate. */
export function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

// The ceiling for the file's counters lives in merge.ts, which must stay
// within it when it advances the lamport (US-10 AC8b); migrate already imports merge.
export { MAX_COUNTER } from './merge';

/** A metadata clock uses the same complete-stamp grammar as a row. Preserve
 *  valid UTC precision; normalize other accepted spellings to UTC. */
function isoOr(value: unknown, fallback: string): string {
  if (!isStamp(value)) return fallback;
  return /^[^a-z]*Z$/.test(value) ? value : new Date(stampInstant(value)).toISOString();
}

/** `a` is later than `b`: as instants when both parse, so an offset or a
 *  precision cannot reorder them (US-09 AC20); as strings otherwise, the order
 *  a value that is not a time always sorted in. */
function after(a: string, b: string): boolean {
  const [ta, tb] = [stampInstant(a), stampInstant(b)];
  return Number.isNaN(ta) || Number.isNaN(tb) ? a > b : ta > tb;
}

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** Every shape a writer stamps with: a day alone, or with a time and an
 *  optional zone. A space for the T, and an hour-only offset, are Postgres's
 *  text style, which files imported from v1 may hold. That form needs its
 *  zone here (US-23 AC6a), though `stampInstant` now reads a zone-less stamp
 *  as UTC. An hour-only offset after a T passes this pattern but not
 *  `stampInstant`, so `isStamp` refuses it. */
const STAMP = /^\d{4}-\d{2}-\d{2}([Tt]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-](0\d|1[0-4])(:?[0-5]\d)?)?| \d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-](0\d|1[0-4])(:?[0-5]\d)?))?$/;

/** A complete stamp (US-23 AC6a): a real calendar day, alone or with a time,
 *  that parses. A real day followed by a broken time or offset, or by junk,
 *  is not one. `Date.parse` alone takes '2026-05-01 junk' and 2026-02-30. */
function isStamp(value: unknown): value is string {
  return typeof value === 'string' && STAMP.test(value) && isCalendarDay(value.slice(0, 10))
    && !Number.isNaN(stampInstant(value));
}

/** With no metadata clock, use the latest valid clock already in the record,
 *  or the epoch when none exists. Never give damaged bytes the reader's time.
 *  Only known clock fields participate; unknown extension data is not a clock. */
function recoveredClock(raw: Record<string, unknown>): string {
  const stamps: unknown[] = [];
  for (const key of ['profile', 'screenings', 'reminderOptIn']) {
    const row = raw[key];
    if (!isObject(row)) continue;
    stamps.push(row.updatedAt);
    // The opt-in's valid nested rows are clocks too (US-17 AC19).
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
  ]) {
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

/** A counter from an untrusted writer: finite, non-negative, integral, bounded. */
export function counterOf(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return Math.min(Math.floor(value), MAX_COUNTER);
}

/**
 * Sanitise the writer-supplied clocks on one last-write-wins record. An
 * out-of-range lamport or a future `updatedAt` would win every merge from here
 * on, freezing a value (a medication statement, a reminder cancellation) the
 * user can no longer correct from any device.
 *
 * Clamped against the file's OWN last write, never against wall-clock `now`:
 * two devices reading the same bytes must compute the same row, or the clamp
 * itself would fork the file.
 */
function sanitizeStamp<T>(row: T, anchor: string): T {
  if (!isObject(row)) return row;
  const lamport = counterOf(row.lamport, 0);
  const clamped = 'lamport' in row && lamport !== row.lamport;
  // Validate the whole stamp before comparing: `after` orders a string that is
  // not a time as a string, so 'not-a-date' read as future and took the
  // anchor, a real date (US-23 AC6a).
  const known = isStamp(row.updatedAt);
  const future = known && after(row.updatedAt as string, anchor);
  // A stamp that is not a time (epoch millis from an agent, a null,
  // 'not-a-date', 2026-02-30, a broken time) is an unknown time. A non-string
  // one is also incomparable: `number > string` and `string > number` are both
  // false, so with tied lamports the merge stops being symmetric. `""` sorts
  // below every ISO string, so it orders against any PRESENT stamp; a row with
  // no `updatedAt` at all is still ordered by present-beats-absent, not by this.
  const mistyped = 'updatedAt' in row && !known && row.updatedAt !== '';
  if (!clamped && !future && !mistyped) return row;
  return {
    ...row,
    ...(clamped ? { lamport } : null),
    ...(future ? { updatedAt: anchor } : null),
    ...(mistyped ? { updatedAt: '' } : null),
  } as T;
}

/** A nested opt-in row worth keeping: a non-empty token (as the object's has
 *  no maximum), a known status, a string address and a provider the app
 *  writes (US-17 AC19). */
function isTokenRow(row: unknown): row is Record<string, unknown> {
  return isObject(row) && typeof row.token === 'string' && row.token !== ''
    && (row.status === 'active' || row.status === 'cancelled') && typeof row.email === 'string'
    && (REMINDER_PROVIDERS as readonly unknown[]).includes(row.provider);
}

/** The opt-in and its `tokens` rows (US-17 AC19): each row's stamp sanitized
 *  as the object's, its own `tokens` dropped; any other row is dropped, and so
 *  is a list left empty. */
function optInOf(optIn: Record<string, unknown>, anchor: string): Record<string, unknown> {
  const { tokens, ...own } = optIn;
  const rows = (Array.isArray(tokens) ? tokens : [])
    .filter(isTokenRow)
    // A row with no stamp is an unknown time, `""`: a row's clock is a string.
    .map(({ tokens: _nested, ...row }) => sanitizeStamp('updatedAt' in row ? row : { ...row, updatedAt: '' }, anchor));
  return { ...sanitizeStamp(own, anchor), ...(rows.length > 0 ? { tokens: rows } : null) };
}

/** The printed row's id plus this suffix, so every device computes the SAME id
 *  for the same conversion and `mergeFiles` folds their copies into one row. */
const SI_SUFFIX = '#si';

/**
 * US-21 phase 3 — rows written before lab values were stored in SI. A clinical
 * row is never edited in place, so the legacy row is CORRECTED: the converted
 * value is appended with `correctsId`, and the printed row flips to
 * `entered-in-error` (monotonic, so an older client still converges).
 *
 * Only rows whose NUMBER changes are corrected — a same-scale spelling ("ug/L"
 * for µg/L) holds the right number already, and a correction row there would
 * assert a value was wrong when it never was. That makes this idempotent, and
 * cheap: a record with nothing to convert returns the array it was given.
 */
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

/**
 * Two lab rows with one id, which the move makes when an agent reused an id
 * across the two arrays: quarantined here, as `mergeFiles` would, so no
 * reader ever sees both under one id (US-66 AC2). Rows with unique ids come
 * back untouched, in their order.
 */
function withUniqueIds(rows: FileLabValue[]): FileLabValue[] {
  return new Set(rows.map((row) => row.id)).size === rows.length ? rows : unionSlotRows(rows);
}

/**
 * The erase list, kept only when it is whole: `ids` strings, and `fromEpoch`
 * an integer from 1 to `eraseEpoch + 1`. Anything else is dropped whole,
 * which reads as an erase that listed nothing, the stricter rule (US-09 AC23).
 */
function erasedRowsOf(value: unknown, eraseEpoch: number): ErasedRows | undefined {
  if (!isObject(value) || !Array.isArray(value.ids) || !value.ids.every((id) => typeof id === 'string')) return undefined;
  const { fromEpoch } = value;
  return Number.isInteger(fromEpoch) && (fromEpoch as number) >= 1 && (fromEpoch as number) <= eraseEpoch + 1
    ? { fromEpoch: fromEpoch as number, ids: value.ids as string[] }
    : undefined;
}

/**
 * Normalise raw parsed JSON into a complete RoadmapFile.
 *
 * @param raw    The result of JSON.parse on the file bytes (or null/garbage).
 * @param opts   deviceId + now, used only to synthesise meta for a fresh/blank file.
 * @throws SchemaTooNewError if raw.schemaVersion > CURRENT_SCHEMA_VERSION.
 */
export function migrateFile(
  raw: unknown,
  opts: { deviceId: string; now: string },
): RoadmapFile {
  // Empty / unreadable → a fresh record.
  if (!isObject(raw)) {
    return createEmptyFile(opts);
  }

  const version = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : BASE_SCHEMA_VERSION;

  // Refuse to downgrade a newer file (forward-compat rule 2).
  if (version > CURRENT_SCHEMA_VERSION) {
    throw new SchemaTooNewError(version, CURRENT_SCHEMA_VERSION);
  }

  // --- v1 normalisation -----------------------------------------------------
  // Spread `raw` FIRST so any unknown top-level fields survive (rule 1), then
  // overwrite with a guaranteed-present, well-typed shape.
  const base = createEmptyFile(opts);
  const rawMeta = isObject(raw.meta) ? raw.meta : {};

  // Spread rawMeta FIRST (rule 1 applies to meta too): rebuilding only the
  // known fields silently dropped everything else — including `eraseEpoch`,
  // which broke the "Delete All My Data" wholesale-win guarantee on every
  // read (a stale device's flush resurrected erased data; US-11 regression
  // tests in roadmap-store-data-safety.test.ts / sync-manager.test.ts).
  const fallback = isStamp(rawMeta.createdAt) || isStamp(rawMeta.updatedAt) ? '' : recoveredClock(raw);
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
  // A complete ISO date-time (a real calendar date, time to at least the minute, Z or an
  // offset) that parses, rewritten in UTC; anything else is dropped, so the
  // erase reads as one from before erasedAt existed and the gate keeps none of
  // the losing side (US-09 AC20).
  if ('erasedAt' in meta) {
    const at = meta.erasedAt;
    // `isStamp`: Date.parse rolls 2026-02-30 over to March 2.
    const ok = isStamp(at) && ISO_DATE_TIME.test(at);
    if (ok) meta.erasedAt = new Date(at).toISOString();
    else delete meta.erasedAt;
  }
  // The file's own last write anchors mutable row and field updatedAt clamps.
  // Immutable measurement/lab createdAt and document addedAt stay as written.
  const anchor = after(meta.createdAt, meta.updatedAt) ? meta.createdAt : meta.updatedAt;
  // Non-object entries are dropped, not passed through: every consumer reads
  // `.id` off a row, so one `null` in an array made every SAVE throw — the
  // localStorage mirror the failure path falls back to included, leaving no
  // way to persist anything again.
  const rowsOf = <T>(rows: unknown): T[] => asArray<T>(rows).filter((r) => isObject(r));
  // Only id-bearing arrays require IDs. Dropped rows are absent on a later
  // save, not quarantined or assigned IDs.
  const idRowsOf = <T>(rows: unknown): T[] => rowsOf<T>(rows)
    .filter((r) => isObject(r) && typeof r.id === 'string' && r.id.length > 0);
  const stamped = <T>(rows: unknown): T[] => rowsOf<T>(rows).map((r) => sanitizeStamp(r, anchor));
  // US-29 AC4: omit malformed clinical days; never invent a date or move a
  // valid observation to another slot. Keep the original timestamp and zone.
  // createdAt is immutable content identity, like document addedAt. Rewriting
  // it against different file anchors forks rows and prevents deletion absorption.
  const dated = <T extends { recordedAt: string }>(rows: unknown): T[] => idRowsOf<T>(rows)
    .filter((r) => isClinicalDay(r.recordedAt));
  // Profile and screenings: the object's own stamp, and each field's (US-10
  // AC6). A field stamp that is not a stamp is dropped, so its field reads the
  // object's stamp; a map with none left is dropped whole. A missing or
  // mistyped `updatedAt` is an unknown time, `""`, as on any row: migration
  // time would let an agent's unstamped write beat a real edit.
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

  // A listed file is stamped at least the version that carries the list, so a
  // reader from before it refuses the file (US-09 AC23); the stamp is below.
  const erasedRows = erasedRowsOf(raw.erasedRows, meta.eraseEpoch ?? 0);
  const { erasedRows: _unchecked, ...rest } = raw;
  // US-66: blood tests out of `measurements`, then old core-named lab rows folded in.
  const blood = moveBloodMeasurements(dated<FileMeasurement>(raw.measurements), dated<FileLabValue>(raw.labValues));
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
    // Immutable rows: createdAt is content identity, never clamped (as documents' addedAt).
    screeningHistory: idRowsOf(raw.screeningHistory),
    labValues: foldLegacyCoreRows(withSiCorrections(withUniqueIds(blood.labValues))),
    documents: idRowsOf(raw.documents),
    reminderPreferences: stamped(raw.reminderPreferences),
    recommendationSnapshots: rowsOf(raw.recommendationSnapshots),
    // Absent stays absent — present-beats-absent is how a cancellation wins.
    ...(isObject(raw.reminderOptIn) ? { reminderOptIn: optInOf(raw.reminderOptIn, anchor) } : null),
  } as RoadmapFile;
  // Every reader drops the listed rows, so the widget, `read_record` and the
  // CLI agree on what the record holds.
  const kept = withoutListed(file, new Set(erasedRows?.ids));
  // Stamped on what it now holds, the move and fold included (US-66 AC15).
  return { ...kept, schemaVersion: recordSchemaVersion(kept) };
}
