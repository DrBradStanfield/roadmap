import { UNDATED_PREVIOUS, type UnifiedExtractionResult } from './lab-extraction';
import { bulkRowTarget } from './bulk-row-target';
import { slotOfRow, validDay } from './record-edits';
import { slotKey } from './record-edit-rules';
import { bulkAppendValues, type BulkRow } from './record-edits-bulk';
import { createEmptyFile, createMeasurement, type FileLabValue, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import type { ChoiceChange, FileChoices } from './upload-choices';
import type { UploadEvent, UploadState } from './upload-flow';
import type { UploadReview } from './upload-review';
import type { UploadPlatform } from './upload-rules';
import type { UploadView, ValueRow } from './upload-view';
import { importRow, isOfferedRef, offeredValues, PROBE_DAY, valueAt } from './import-review';
import type { UnitSystem } from './units';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// mergeFiles breaks a createdAt tie by the larger id. Every row here is created at NOW.
// Reset the ids' own stream for each seed and phase.
let ids: (() => number) | null = null;
export const seedIds = (seed: number, phase: 'setup' | 'run') => { ids = mulberry32(((seed * 2 + (phase === 'run' ? 1 : 0)) ^ 0x9e3779b9) >>> 0); };
const seededUuid = () => {
  if (!ids) throw new Error('seededUuid outside a seed: call seedIds first');
  const hex = Array.from({ length: 32 }, () => Math.floor(ids!() * 16).toString(16));
  hex[12] = '4';
  hex[16] = (8 + Math.floor(ids() * 4)).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
};
export async function withSeededIds<T>(body: () => Promise<T>): Promise<T> {
  const own = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, writable: true, value: seededUuid });
  try { return await body(); } finally {
    if (own) Object.defineProperty(globalThis.crypto, 'randomUUID', own);
    else delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
    ids = null;
  }
}

export const NOW = '2026-11-02T00:00:00.000Z';
export const DAY = '2026-11-01';
export const PAST = '2026-10-01';
export const PICKED_DAY = '2026-10-20';
export const FUTURE = '2026-12-01';
/** A previous column's day before every report and test day the run picks. */
export const EARLY = '2026-09-01';
// The day printed in a dated previous column.
export const COLUMN = '2026-09-15';
// The server keeps a future own day only when it falls before the report date.
export const REPORT_FUTURE = '2026-12-15';

// failWrites lists files whose original the cloud refuses. system gives the web's units for core values.
export interface Setup { extractions: Record<string, UnifiedExtractionResult>; record: RoadmapFile; cloud: boolean; failWrites: string[]; platform: UploadPlatform; system: UnitSystem }


export type Step =
  | { type: 'event'; e: UploadEvent }
  // merge uses another device's copy of the record as the upload began.
  | { type: 'record'; rows: BulkRow[]; merge: boolean }
  | { type: 'delete'; id: string }
  // tap uses the page drawn before another writer acts. free names a held row to delete.
  | { type: 'tap'; rows: BulkRow[]; merge: boolean; free: string | null }
  | { type: 'save'; ok: boolean; meanwhile: BulkRow[] | null; merge: boolean; free: string | null; when: 'beforeSave' | 'beforeCommit' };

type Row = FileMeasurement | FileLabValue;
export const rowsOf = (f: RoadmapFile): Row[] => [...f.measurements, ...f.labValues];
export const isActive = (row: Row) => (row.status ?? 'active') === 'active';
export const key = (fileId: string, ref: string) => `${fileId}|${ref}`;

export function shownWritable(view: UploadView, review: UploadReview, s: UploadState): Set<string> {
  const waiting = new Set(review.labFiles.filter((f) => f.needsDay).map((f) => f.fileId));
  const out = new Set<string>();
  for (const row of allRows(view)) {
    if (!row.ticked || row.error || row.copy || row.reasons.includes('outOfRange') || waiting.has(row.fileId)) continue;
    if (heldAt(s, row.fileId, row.ref)) continue;
    if (row.conflict !== null && !row.replacing) continue;
    out.add(key(row.fileId, row.ref));
  }
  return out;
}
const heldAt = (s: UploadState, fileId: string, ref: string) => ('files' in s ? s.files : []).some((f) => f.id === fileId && f.status.s === 'read' && f.status.choices.typed?.[ref] !== undefined);
export const allRows = (view: UploadView): ValueRow[] => [
  ...view.sections.flatMap((s) => (s.kind === 'unsure' ? s.rows : [])),
  ...(view.sure?.rows ?? []),
];
export const written = (review: UploadReview) => new Set(review.classification.values.filter((v) => v.sent && v.writes).map((v) => key(review.labFiles[v.file].fileId, v.ref)));

export class Failure extends Error { constructor(public prop: string, msg: string) { super(`${prop}: ${msg}`); } }
export const fail = (prop: string, msg: string): never => { throw new Failure(prop, msg); };

export type Note = (gap: string) => void;

export function sourceKey(fileId: string, x: UnifiedExtractionResult, ref: string): string {
  const printed = valueAt(x, ref)?.value.recordedAt;
  return `${fileId}|${printed === undefined ? 'test' : printed === UNDATED_PREVIOUS ? 'previous' : `printed:${printed}`}`;
}

// An older app can leave half a blood pressure reading that the batch now refuses alone.
export function writeRows(file: RoadmapFile, rows: BulkRow[]): RoadmapFile {
  const run = bulkAppendValues(file, rows, NOW);
  const alone = run.measurementRefusals.filter((r) => r.message === PRESSURE_NEEDS_BOTH).map(({ index }) => {
    const row = rows[index] as Extract<BulkRow, { kind: 'measurement' }>;
    return createMeasurement({ id: crypto.randomUUID(), metricType: row.metricType, value: row.value, recordedAt: row.recordedAt, createdAt: NOW, source: row.source });
  });
  return alone.length ? { ...run.file, measurements: [...run.file.measurements, ...alone] } : run.file;
}

export function refusedAnyDay(st: { extraction: UnifiedExtractionResult; choices: FileChoices }, ref: string): boolean {
  const edit = st.choices.edits[ref];
  const row = importRow(st.extraction, ref, PROBE_DAY, edit !== undefined ? { edited: { value: edit } } : {});
  return !!row && bulkAppendValues(createEmptyFile({ deviceId: 'oracle', now: NOW }), [row], NOW).refused.length > 0;
}

export const fullDayChange = (c: ChoiceChange) => {
  const day = 'testDay' in c ? c.testDay : 'previousDay' in c ? c.previousDay : 'columnDay' in c ? c.day : undefined;
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day);
};

export function checkDayChange(before: UploadView, after: UploadView, s: UploadState, e: Extract<UploadEvent, { type: 'chose' }>) {
  const keys = (v: UploadView) => new Map(v.sections.flatMap((x) => ('key' in x ? [[`${x.kind} ${x.fileId}`, x.key] as const] : [])));
  const was = keys(before);
  for (const [id, k] of keys(after)) {
    const [kind, fileId] = id.split(' ');
    if (k !== `${fileId}|${kind === 'undated' ? 'test' : 'previous'}`) fail('K1', `${id}'s control is keyed ${k}`);
    if (was.has(id) && was.get(id) !== k) fail('K1', `${id}'s control was ${was.get(id)}, now ${k}`);
  }
  const change = e.change;
  const source = 'testDay' in change ? 'test' : 'previousDay' in change ? 'previous' : 'columnDay' in change ? `printed:${change.columnDay}` : null;
  const day = new Map(allRows(before).map((r) => [key(r.fileId, r.ref), r.day]));
  for (const row of allRows(after)) {
    const k = key(row.fileId, row.ref);
    if (!day.has(k) || day.get(k) === row.day) continue;
    const st = 'files' in s ? s.files.find((f) => f.id === row.fileId)?.status : undefined;
    if (st?.s !== 'read') continue;
    const own = sourceKey(row.fileId, st.extraction, row.ref);
    if (row.fileId === e.id && own === `${e.id}|${source}`) continue;
    const printed = valueAt(st.extraction, row.ref)?.value.recordedAt;
    const pick = printed === UNDATED_PREVIOUS ? st.choices.previousDay : st.choices.columnDays?.[printed ?? ''];
    if (row.fileId === e.id && source === 'test' && !own.endsWith('|test') && (row.day === null || row.day === validDay(pick ?? undefined, { now: NOW })?.slice(0, 10))) continue;
    fail('K1', `a ${source} day change in ${e.id} moved ${k} (${own}) from ${day.get(k)} to ${row.day}`);
  }
}

export function checkOracles(s: UploadState, review: UploadReview, record: RoadmapFile) {
  const today = NOW.slice(0, 10);
  const reads = new Map(('files' in s ? s.files : []).flatMap((f) => (f.status.s === 'read' ? [[f.id, f.status] as const] : [])));
  const held = rowsOf(record).filter(isActive);
  const facts = (fi: number, ref: string, sent = true) => {
    const lf = review.labFiles[fi];
    const st = reads.get(lf.fileId)!;
    const x = st.extraction;
    const printed = valueAt(x, ref)?.value;
    const own = printed?.recordedAt === UNDATED_PREVIOUS ? undefined : printed?.recordedAt;
    const { day } = expectedDay(st, ref);
    const edit = st.choices.edits[ref];
    const row = day ? importRow(x, ref, day, edit !== undefined && (sent || s.platform === 'web') ? { edited: { value: edit } } : {}) : null;
    return { printed, own, row, slot: row ? slotKey(bulkRowTarget(row).slot, bulkRowTarget(row).metric, row.recordedAt) : null };
  };
  const values = review.classification.values;
  for (const v of values) {
    if (v.ref[0] === 'r') { if (v.group !== 'notSaved' || v.reason !== 'noUnit') fail('O', `${v.ref} refused row is ${v.group}`); continue; }
    if (!isOfferedRef(v.ref)) continue;
    if (expectedDay(reads.get(review.labFiles[v.file].fileId)!, v.ref).waits) { if (v.sent && v.writes) fail('O', `${v.ref} waits for its column's day and is written`); continue; }
    const f = facts(v.file, v.ref, v.sent);
    if (v.group === 'saved') {
      if (!f.row || !f.slot) fail('O', `${v.ref} saved with no day`);
      const equal = (value: number) => Math.abs(value - f.row!.value) < 1e-9;
      const inRecord = held.some((h) => slotOfRow(h) === f.slot && equal(h.value) && (h.comparator ?? null) === (f.row!.comparator ?? null));
      const holds = (o: { file: number; ref: string }) => heldAt(s, review.labFiles[o.file].fileId, o.ref);
      const sibling = 'duplicate' in v && v.duplicate && values.some((o) => o !== v && o.sent && (o.writes || o.group === 'saved' || holds(o)) && facts(o.file, o.ref).slot === f.slot && facts(o.file, o.ref).row && equal(facts(o.file, o.ref).row!.value));
      if (!inRecord && !sibling) fail('O', `${review.labFiles[v.file].fileId} ${v.ref} classed saved with no equal reading held or written in ${f.slot}`);
    }
    if (v.group === 'notSaved') {
      const unit = v.ref[0] === 'a' && (f.printed as { unit?: string } | undefined)?.unit === 'zzz';
      const future = f.own !== undefined && f.own > today;
      // A value with two causes may be named for either.
      const causes = [...(unit ? ['unit'] : []), ...(future ? [v.ref[0] === 'v' ? 'futureCoreDay' : 'futureDay'] : [])];
      if (!causes.length) causes.push('sameDay');
      if (!causes.includes(v.reason)) fail('O', `${v.ref} not saved for ${v.reason}, its generated cause is ${causes.join(' or ')}`);
      if (causes[0] === 'sameDay' && !values.some((o) => o !== v && o.sent && facts(o.file, o.ref).slot === f.slot)) fail('O', `${v.ref} sameDay with no other reading that day`);
      if ((v.reason === 'futureDay' || v.reason === 'futureCoreDay') && !(f.own && f.own > today)) fail('O', `${v.ref} future-day with own day ${f.own}`);
    }
  }
}

export function checkDays(s: UploadState, review: UploadReview) {
  for (const lf of review.labFiles) {
    const f = 'files' in s ? s.files.find((x) => x.id === lf.fileId) : undefined;
    if (f?.status.s !== 'read') continue;
    for (const { ref } of offeredValues(f.status.extraction)) {
      const want = expectedDay(f.status, ref);
      const got = lf.days[ref]?.slice(0, 10) ?? null;
      if (got !== want.day || lf.waits.includes(ref) !== want.waits) fail('P8', `${lf.fileId}|${ref} has day ${got}${lf.waits.includes(ref) ? ' (waits)' : ''}, expected ${want.day}${want.waits ? ' (waits)' : ''}`);
    }
  }
}

export function expectedDay(st: { extraction: UnifiedExtractionResult; choices: FileChoices }, ref: string): { day: string | null; waits: boolean } {
  const { extraction: x, choices } = st;
  const real = (d: string | null | undefined) => (d ? validDay(d, { now: NOW })?.slice(0, 10) ?? null : null);
  const test = real(choices.testDay ?? x.reportDate);
  const before = (pick: string | null | undefined) => { const d = real(pick); return d && (!test || d < test) ? d : null; };
  const printed = valueAt(x, ref)?.value.recordedAt;
  if (printed === undefined) return { day: test, waits: false };
  if (printed === UNDATED_PREVIOUS) return { day: before(choices.previousDay), waits: false };
  const pick = real(printed) ? choices.columnDays?.[printed] : undefined;
  if (pick === undefined) return { day: printed.slice(0, 10), waits: false };
  const day = before(pick);
  return { day, waits: day === null };
}

export function checkFhir(before: RoadmapFile, after: RoadmapFile) {
  const slots = new Map<string, number>();
  for (const row of rowsOf(after)) if (isActive(row)) slots.set(slotOfRow(row), (slots.get(slotOfRow(row)) ?? 0) + 1);
  for (const [slot, n] of slots) if (n > 1) fail('P5', `${n} active rows in ${slot}`);
  const now = new Map(rowsOf(after).map((row) => [row.id, row]));
  for (const old of rowsOf(before)) {
    const next = now.get(old.id);
    if (!next) fail('P5', `row ${old.id} removed`);
    const flipped = isActive(old) && next!.status === 'entered-in-error';
    if (flipped) {
      if (!rowsOf(after).some((row) => row.correctsId === old.id && isActive(row))) fail('P5', `${old.id} flipped with no correction`);
      if (JSON.stringify({ ...next, status: old.status }) !== JSON.stringify(old)) fail('P5', `${old.id} changed beyond its status`);
    } else if (JSON.stringify(next) !== JSON.stringify(old)) fail('P5', `${old.id} mutated`);
  }
  for (const row of rowsOf(after)) {
    if (now.get(row.id) && rowsOf(before).some((b) => b.id === row.id)) continue;
    if (row.correctsId && !rowsOf(before).some((b) => b.id === row.correctsId)) fail('P5', `${row.id} corrects a row the record never held`);
  }
}

export function columnFixes(s: UploadState, lf: UploadReview['labFiles'][number]): ChoiceChange[] {
  const f = 'files' in s ? s.files.find((x) => x.id === lf.fileId) : undefined;
  if (f?.status.s !== 'read') return [];
  const { extraction } = f.status;
  return [...new Set(lf.waits.map((ref) => valueRecordedAt(extraction, ref)!))].map((columnDay) => ({ columnDay, day: EARLY }));
}

export const unitsOf = (setup: Setup) => (setup.platform === 'web' ? () => setup.system : undefined);

export const valueRecordedAt = (x: UnifiedExtractionResult, ref: string) => valueAt(x, ref)?.value.recordedAt;
