import { UNDATED_PREVIOUS, isUrineOrRatioUnit, type AdditionalLabValue, type ExtractedValue, type UnifiedExtractionResult } from './lab-extraction';
import { labTestLabel } from './lab-catalog';
import { DAY_NOT_HAPPENED, LAB_DAY_REFUSAL } from './lab-series';
import { validDay } from './record-edits';
import { slotKey } from './record-edit-rules';
import { slotIndex, bulkAppendValues, type BulkAppendResult, type BulkRow } from './record-edits-bulk';
import { OTHER_HALF, PRESSURE_NEEDS_BOTH } from './pressure-halves';
import { dayOf } from './record-time';
import { bulkRowTarget } from './bulk-row-target';
import { coreStored } from './blood-tests';
import { isClinicalDay } from './measurement-history';
import { placeReadings, readingRank, sameReading, type Quantity } from './review-slots';
import { METRIC_LABELS } from './mappings';
import { DOCUMENT_TYPES, type DocumentType } from './validation';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import type { MetricType } from './units';

export interface ImportFile {
  result: Pick<UnifiedExtractionResult, 'classification'> & Partial<Pick<UnifiedExtractionResult, 'values' | 'additionalValues' | 'refusedValues' | 'unreadValues' | 'droppedValueCount' | 'document'>>;
  /** Rows offered to Save by ref, built by `importRow`. An absent ref is not sent. */
  rows: Readonly<Record<string, BulkRow>>;
  /** Effective day by ref for unsent values; null while undated. */
  days: Readonly<Record<string, string | null>>;
  /** Unsent values preview with their edit, never a Replace. They have no slot yet. */
  options?: Readonly<Record<string, ImportOptions>>;
}
/** `correctsId` selects Replace for the named row. */
export interface ImportOptions { correctsId?: string; edited?: { value: number } }

/** Ref format: `v<i>` for core values, `a<i>` for additional labs. */
export type OfferedValue = { ref: string; kind: 'core'; value: ExtractedValue } | { ref: string; kind: 'lab'; value: AdditionalLabValue };
type Offers = Partial<Pick<UnifiedExtractionResult, 'values' | 'additionalValues'>>;

export const offeredValues = (result: Offers): OfferedValue[] => [
  ...(result.values ?? []).map((value, i): OfferedValue => ({ ref: `v${i}`, kind: 'core', value })),
  ...(result.additionalValues ?? []).map((value, i): OfferedValue => ({ ref: `a${i}`, kind: 'lab', value })),
];

export function valueAt(result: Offers, ref: string): OfferedValue | undefined {
  const i = Number(ref.slice(1));
  const core = ref[0] === 'v' && Number.isInteger(i) ? result.values?.[i] : undefined;
  const lab = ref[0] === 'a' && Number.isInteger(i) ? result.additionalValues?.[i] : undefined;
  return core ? { ref, kind: 'core', value: core } : lab ? { ref, kind: 'lab', value: lab } : undefined;
}

export const isCoreRef = (ref: string) => ref[0] === 'v';

/** `moving` maps printed days to picked days. Days in `waiting` have no valid pick yet. */
export interface ColumnDays { moving: ReadonlyMap<string, string>; waiting: ReadonlySet<string> }

export function valueDays(result: ImportFile['result'], fileDay: string | null, undatedDay: string | null = null, columns?: ColumnDays): Record<string, string | null> {
  const day = (own?: string) => (own === undefined ? fileDay : own === UNDATED_PREVIOUS ? undatedDay : columns?.waiting.has(own) ? null : columns?.moving.get(own) ?? own);
  return Object.fromEntries(offeredValues(result).map(({ ref, value }) => [ref, day(value.recordedAt)]));
}

/** `edited.value` is in SI for core values, or `edited.unit` (else the value's unit) for labs.
 * An edited limit is an exact number. */
export function importRow(result: ImportFile['result'], ref: string, day: string, opts: { correctsId?: string; edited?: { value: number; unit?: string } } = {}): BulkRow | null {
  const at = valueAt(result, ref);
  if (!at) return null;
  const { correctsId, edited } = opts;
  const common = { recordedAt: day, source: edited ? 'lab_import_edited' as const : 'lab_import' as const, ...(correctsId ? { correctsId } : null) };
  if (at.kind === 'core') {
    const v = at.value;
    return { kind: 'measurement', metricType: v.metric, value: edited ? edited.value : v.valueSI, ...common, ...(!edited && v.comparator ? { comparator: v.comparator } : null) };
  }
  const a = at.value;
  return {
    kind: 'lab', metricName: a.name, value: edited ? edited.value : a.value, unit: edited?.unit ?? a.unit,
    referenceLow: a.referenceLow ?? null, referenceHigh: a.referenceHigh ?? null, ...common, ...(!edited && a.comparator ? { comparator: a.comparator } : null),
  };
}

export function reportImportFile(
  result: ImportFile['result'], ticked: Iterable<string>, day: string | null, now: string, undatedDay: string | null = null,
  options: Readonly<Record<string, ImportOptions>> = {}, columns?: ColumnDays,
): ImportFile {
  const days = valueDays(result, day, undatedDay, columns);
  const rows: Record<string, BulkRow> = {};
  for (const ref of ticked) {
    const on = days[ref] ? validDay(days[ref]!, { now }) : null;
    const row = on ? importRow(result, ref, on, options[ref]) : null;
    if (row) rows[ref] = row;
  }
  return { result, rows, days };
}

export const isOfferedRef = (ref: string) => /^[va]\d+$/.test(ref);

/** `outOfRange` includes a refused blood pressure pair. */
export type UnsureReason = 'confidence' | 'question' | 'unitGuessed' | 'outOfRange' | 'conflict';
export const NOT_SAVED_REASONS = ['unit', 'noUnit', 'misread', 'scale', 'unreadable', 'urine', 'sameDay', 'futureDay', 'futureCoreDay'] as const;
export type NotSavedReason = (typeof NOT_SAVED_REASONS)[number];

/**
 * `r<i>` is refused, `u<i>` unread. An unnamed unread row has an empty label.
 * Count only the winner of a duplicate. A copy inherits its winner’s group and refusal, never its own Replace.
 */
export type ClassifiedValue =
  // Sure needs no review row. Saved is already held or duplicated. Waiting has no day yet.
  | { file: number; ref: string; label: string; sent: boolean; writes: boolean; group: 'sure' | 'saved' | 'waiting'; refusal?: ImportRefusal; duplicate?: true; copy?: true }
  | { file: number; ref: string; label: string; sent: boolean; writes: boolean; group: 'unsure'; reasons: UnsureReason[]; refusal?: ImportRefusal; copy?: true }
  | { file: number; ref: string; label: string; sent: boolean; writes: boolean; group: 'notSaved'; reason: NotSavedReason; refusal?: ImportRefusal; copy?: true };
export type ImportRefusal = { lab: BulkAppendResult['refused'][number] } | { measurement: BulkAppendResult['measurementRefusals'][number] };

/** A sent value had an input row. Submit only the rows marked by `writes`, in returned order. */
export interface ImportClassification { values: ClassifiedValue[]; rows: BulkRow[] }

function heldReadings(record: RoadmapFile): (slot: string) => Quantity | undefined {
  const index = slotIndex(record);
  return (slot) => {
    const row = index.get(slot);
    if (!row) return undefined;
    const limit = row.comparator ? { comparator: row.comparator } : null;
    return 'metricType' in row || row.core ? { valueSI: row.value, ...limit } : { lab: { name: row.metricName, value: row.value, unit: row.unit, ...limit } };
  };
}

const slotFor = (row: BulkRow, target: ReturnType<typeof bulkRowTarget>): string => slotKey(target.slot, target.metric, row.recordedAt);
export const rowSlot = (row: BulkRow): string => slotFor(row, bulkRowTarget(row));

function slotOf(row: BulkRow): { slot: string; quantity: Quantity } {
  const target = bulkRowTarget(row);
  const limit = row.comparator ? { comparator: row.comparator } : null;
  const slot = slotFor(row, target);
  if (row.kind === 'measurement') return { slot, quantity: { valueSI: row.value, ...limit } };
  const asCore = !target.asLab ? coreStored(target.named as MetricType, row.value, row.unit)?.value : undefined;
  return { slot, quantity: asCore !== undefined ? { valueSI: asCore, ...limit } : { lab: { name: row.metricName, value: row.value, unit: row.unit, ...limit } } };
}

export const labReason = (r: BulkAppendResult['refused'][number]): NotSavedReason =>
  r.fault === 'implausible' || r.fault === 'ceiling' ? 'misread' : r.fault === 'scale' || r.fault === 'decimal' ? 'scale' : r.unit.trim() ? 'unit' : 'noUnit';

export function refusedAlone(row: BulkRow, now: string): boolean {
  const run = bulkAppendValues(createEmptyFile({ deviceId: 'review', now }), [row], now);
  // A missing partner alone must not disqualify a blood pressure half from its slot.
  return run.outcomes[0] === 'refused' && run.measurementRefusals[0]?.message !== PRESSURE_NEEDS_BOTH;
}

const isOtherHalf = (a: BulkRow, b: BulkRow | null): boolean =>
  a.kind === 'measurement' && b?.kind === 'measurement' && b.metricType === OTHER_HALF.get(a.metricType) && dayOf(b.recordedAt) === dayOf(a.recordedAt);

/** Placeholder day used on an empty record to probe refusals for undated values. */
export const PROBE_DAY = '2000-01-01';

type Info = { file: number; ref: string; label: string; reasons: UnsureReason[]; rank: 0 | 1 | 2 };
type Group = ClassifiedValue extends infer V ? V extends ClassifiedValue ? Omit<V, 'file' | 'ref' | 'label' | 'sent'> : never : never;

function groupsOf(rows: Array<{ row: BulkRow; reasons: UnsureReason[] }>, record: RoadmapFile, held: (slot: string) => Quantity | undefined, now: string): Group[] {
  const run = bulkAppendValues(record, rows.map((r) => r.row), now);
  let lab = 0;
  return rows.map(({ row, reasons }, k): Group => {
    const { slot, quantity } = slotOf(row);
    const holder = held(slot);
    const differs = !!holder && (row.source === 'lab_import_edited' || !sameReading(quantity, holder));
    const all = (more: UnsureReason[]): Group => {
      const list = [...reasons, ...more, ...(differs || row.correctsId ? ['conflict' as const] : [])];
      return list.length ? { group: 'unsure', reasons: [...new Set(list)], writes: false } : { group: 'sure', writes: false };
    };
    const outcome = run.outcomes[k];
    if (outcome === 'written') return { ...all([]), writes: true };
    if (outcome === 'skipped') return holder && !differs && !row.correctsId ? { group: 'saved', writes: false } : all(['conflict']);
    if (run.futureRows.has(k)) return { group: 'notSaved', reason: row.kind === 'measurement' ? 'futureCoreDay' : 'futureDay', writes: false };
    const range = run.measurementRefusals.find((r) => r.index === k);
    if (range) return { ...all(['outOfRange']), refusal: { measurement: range } };
    const refused = run.refused[lab++];
    return { group: 'notSaved', reason: labReason(refused), writes: false, refusal: { lab: refused } };
  });
}

/** Recompute before saving whenever a day, tick, edit or Replace changes. */
export function classifyImportValues(files: readonly ImportFile[], record: RoadmapFile, now: string): ImportClassification {
  const empty = createEmptyFile({ deviceId: 'review', now });
  const sent: Array<Info & { row: BulkRow }> = [];
  const unsent: Array<Info & { day: string | null }> = [];
  files.forEach(({ result, rows, days }, file) => {
    if (result.classification !== 'lab_report') return;
    const add = (ref: string, label: string, reasons: UnsureReason[], recordedAt?: string) => {
      const info: Info = { file, ref, label, reasons, rank: readingRank(recordedAt, UNDATED_PREVIOUS) };
      const row = rows[ref];
      if (row && isClinicalDay(row.recordedAt)) sent.push({ ...info, row });
      else unsent.push({ ...info, day: isClinicalDay(days[ref]) ? days[ref]!.slice(0, 10) : null });
    };
    for (const { ref, kind, value: v } of offeredValues(result)) {
      if (kind === 'core') add(ref, METRIC_LABELS[v.metric] ?? labTestLabel(v.metric), [
        ...(v.confidence !== 'high' ? ['confidence' as const] : []), ...(v.question ? ['question' as const] : []), ...(v.unitGuessed ? ['unitGuessed' as const] : []),
      ], v.recordedAt);
      else add(ref, labTestLabel(v.name), [
        ...(v.confidence && v.confidence !== 'high' ? ['confidence' as const] : []), ...(v.question ? ['question' as const] : []),
      ], v.recordedAt);
    }
  });

  // A row refused on its own must leave the slot free for a valid reading.
  const alone = sent.map((s) => refusedAlone(s.row, now));
  const placed = sent.map((_, i) => i).filter((i) => !alone[i]);
  const held = heldReadings(record);
  const heldEmpty = heldReadings(empty);
  const kept = sent.map((x) => !x.row.correctsId && held(rowSlot(x.row)) !== undefined);
  const placements = placeReadings(placed.map((i) => ({ ...slotOf(sent[i].row), rank: sent[i].rank, edited: sent[i].row.source === 'lab_import_edited', sent: true })), held);
  const places = new Map(placed.map((i, k) => [i, { place: placements[k].place, winner: placements[k].winner === undefined ? undefined : placed[placements[k].winner!] }]));
  const loses = (i: number) => places.get(i)?.place === 'duplicate' || places.get(i)?.place === 'hidden';
  const batch = sent.map((_, i) => i).filter((i) => !loses(i)).sort((i, j) => sent[i].rank - sent[j].rank || i - j);

  const groups = new Map<number, Group>(groupsOf(batch.map((i) => sent[i]), record, held, now).map((g, k) => [batch[k], g]));
  // Ignore kept readings. If the report sends matching BP halves and all fail alone,
  // omit even a correction or completion. Recheck other reports without it.
  const leftOut = new Set(batch.filter((i) => {
    if (!groups.get(i)!.writes) return false;
    const others = sent.map((_, j) => j).filter((j) => sent[j].file === sent[i].file && isOtherHalf(sent[i].row, sent[j].row) && !kept[j]);
    return others.length > 0 && others.every((j) => alone[j]);
  }));
  if (leftOut.size) {
    const rest = batch.filter((i) => !leftOut.has(i));
    groupsOf(rest.map((i) => sent[i]), record, held, now).forEach((g, k) => groups.set(rest[k], g));
    for (const i of leftOut) {
      const g = groups.get(i)!;
      const measurement = { index: -1, metricType: bulkRowTarget(sent[i].row).metric, reason: 'invalid-value' as const, message: PRESSURE_NEEDS_BOTH };
      groups.set(i, { group: 'unsure', reasons: [...new Set([...(g.group === 'unsure' ? g.reasons : []), 'outOfRange' as const])], writes: false, refusal: { measurement } });
    }
  }
  const label = (s: Info, sentHere: boolean) => ({ file: s.file, ref: s.ref, label: s.label, sent: sentHere });
  const values: ClassifiedValue[] = batch.map((i) => ({ ...label(sent[i], true), ...groups.get(i)! }) as ClassifiedValue);
  sent.forEach((s, i) => {
    if (!loses(i)) return;
    const { place, winner } = places.get(i)!;
    const won = groups.get(winner!)!;
    const inherited: Group = place === 'hidden' ? { group: 'notSaved', reason: 'sameDay', writes: false }
      : won.writes || won.group === 'saved' ? { group: 'saved', writes: false, duplicate: true } : { ...won, writes: false, copy: true };
    values.push({ ...label(s, true), ...inherited } as ClassifiedValue);
  });

  const preview = (u: Info & { day: string | null }): BulkRow | null => {
    const edited = files[u.file].options?.[u.ref]?.edited;
    return importRow(files[u.file].result, u.ref, u.day ?? PROBE_DAY, edited ? { edited } : {});
  };
  // Preview a blood pressure half with its own report’s other half for that day.
  const otherHalf = (u: Info, row: BulkRow): BulkRow | undefined => {
    const rows = [...sent.filter((s) => s.file === u.file).map((s) => s.row), ...unsent.filter((v) => v.file === u.file && v !== u).map(preview)];
    return rows.find((r) => isOtherHalf(row, r)) ?? undefined;
  };
  for (const u of unsent) {
    const row = preview(u)!;
    const half = otherHalf(u, row);
    const probe = [{ row, reasons: [...u.reasons] }, ...(half ? [{ row: half, reasons: [] }] : [])];
    const [g] = u.day ? groupsOf(probe, record, held, now) : groupsOf(probe, empty, heldEmpty, now);
    const shown: Group = u.day || g.group === 'notSaved' || (g.group === 'unsure' && g.reasons.includes('outOfRange')) ? { ...g, writes: false } : { group: 'waiting', writes: false };
    values.push({ ...label(u, false), ...shown } as ClassifiedValue);
  }

  files.forEach(({ result }, file) => {
    if (result.classification !== 'lab_report') return;
    const notSaved = (ref: string, name: string, reason: NotSavedReason): ClassifiedValue => ({ file, ref, label: name, sent: false, writes: false, group: 'notSaved', reason });
    (result.refusedValues ?? []).forEach((v, i) => values.push(notSaved(`r${i}`, METRIC_LABELS[v.metric] ?? labTestLabel(v.metric),
      !v.unit.trim() ? 'noUnit' : v.metric === 'creatinine' && isUrineOrRatioUnit(v.unit) ? 'urine' : 'unit')));
    const unread = result.unreadValues ?? [];
    unread.forEach((v, i) => values.push(notSaved(`u${i}`, v.name ? labTestLabel(v.name) : '', 'unreadable')));
    const unnamed = Math.max(0, (result.droppedValueCount ?? 0) - unread.length);
    for (let i = 0; i < unnamed; i++) values.push(notSaved(`u${unread.length + i}`, '', 'unreadable'));
  });
  return { values, rows: batch.filter((i) => groups.get(i)!.writes).map((i) => sent[i].row) };
}

export const documentKind = (t: string): DocumentType => ((DOCUMENT_TYPES as readonly string[]).includes(t) ? t as DocumentType : 'other');

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const KIND_WORDS: Record<DocumentType, [string, string]> = {
  scan_result: ['scan result', 'scan results'],
  clinic_letter: ['clinic letter', 'clinic letters'],
  discharge_summary: ['discharge summary', 'discharge summaries'],
  pathology_report: ['pathology report', 'pathology reports'],
  vaccination_record: ['vaccination record', 'vaccination records'],
  other: ['other document', 'other documents'],
};

export const NOT_SAVED_TEXT: Record<NotSavedReason, string> = {
  unit: 'this unit is not one we know for this test',
  noUnit: 'no unit was printed',
  misread: 'the number looks misread. Check the report',
  scale: 'the number and its range are on different scales',
  unreadable: 'could not be read',
  urine: 'this unit is usually a urine result',
  sameDay: 'another reading of this test is on the same day',
  futureDay: LAB_DAY_REFUSAL,
  futureCoreDay: DAY_NOT_HAPPENED,
};

export function notSavedGroups(values: readonly ClassifiedValue[]): { total: number; lines: Array<{ reason: NotSavedReason; labels: string[]; text: string }>; other: string | null } {
  const notSaved = values.filter((v): v is Extract<ClassifiedValue, { group: 'notSaved' }> => v.group === 'notSaved');
  const byReason = new Map<NotSavedReason, string[]>();
  for (const v of notSaved) {
    if (!v.label) continue;
    const labels = byReason.get(v.reason) ?? [];
    if (!labels.includes(v.label)) byReason.set(v.reason, [...labels, v.label]);
  }
  const lines = [...byReason].map(([reason, labels]) => ({ reason, labels, text: `${labels.join(', ')}: ${NOT_SAVED_TEXT[reason]}` }));
  const unnamed = notSaved.filter((v) => !v.label).length;
  const other = unnamed > 0 ? `${unnamed} ${lines.length ? 'other ' : ''}${unnamed === 1 ? 'value' : 'values'} could not be read` : null;
  return { total: notSaved.length, lines, other };
}

export const IMPORT_REVIEW_TEXT = {
  checkTitle: (k: number) => (k === 1 ? 'Check this value' : `Check these ${plural(k, 'value')}`),
  checkFooter: 'We were not sure about these. Check each against the report.',
  conflictKept: 'Your record already has a different value for this day. It stays as it is.',
  willSave: (n: number) => `${plural(n, 'value')} will be saved`,
  showAll: (n: number) => `Show all ${n}`,
  hide: 'Hide',
  alreadySaved: (n: number) => `${n} already in your record`,
  save: (n: number) => `Save ${plural(n, 'value')}`,
  notSavedTitle: (n: number) => `${plural(n, 'value')} not saved`,
  notSavedFooter: 'To add one, use + Add a blood test after saving.',
} as const;
