import { UNDATED_PREVIOUS, isUrineOrRatioUnit, resolveCoreMetricName, resolveLabValues, type AdditionalLabValue, type ExtractedValue, type UnifiedExtractionResult } from './lab-extraction';
import { labTestLabel } from './lab-catalog';
import { DAY_NOT_HAPPENED, LAB_DAY_REFUSAL } from './lab-series';
import { validDay } from './record-edits';
import { slotKey } from './record-edit-rules';
import { slotIndex, bulkAppendValues, type BulkAppendResult, type BulkRow } from './record-edits-bulk';
import { OTHER_HALF, PRESSURE_NEEDS_BOTH } from './pressure-halves';
import { pressureMates } from './pressure-readings';
import { dayOf } from './record-time';
import { bulkRowTarget } from './bulk-row-target';
import { coreStored } from './blood-tests';
import { isClinicalDay } from './measurement-history';
import { placeReadings, readingRank, sameReading, type Quantity } from './review-slots';
import { METRIC_LABELS } from './mappings';
import { DOCUMENT_TYPES, type DocumentType } from './validation';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';

export { IMPORT_REVIEW_TEXT, KIND_WORDS } from './upload-text';

export interface ImportFile {
  result: Pick<UnifiedExtractionResult, 'classification'> & Partial<Pick<UnifiedExtractionResult, 'values' | 'additionalValues' | 'refusedValues' | 'unreadValues' | 'droppedValueCount' | 'document'>>;
  rows: Readonly<Record<string, BulkRow>>;
  days: Readonly<Record<string, string | null>>;
  /** Unsent values preview with their edit, never a Replace. They have no slot yet. */
  options?: Readonly<Record<string, ImportOptions>>;
}
/** `correctsId` selects Replace for the named row. */
export interface ImportOptions { correctsId?: string; edited?: { value: number } }

/** Ref format: `v<i>` for core values, `a<i>` for additional labs. */
export type OfferedValue = { ref: string; kind: 'core'; value: ExtractedValue } | { ref: string; kind: 'lab'; value: AdditionalLabValue };
type Offers = Partial<Pick<UnifiedExtractionResult, 'values' | 'additionalValues'>>;

// A blood pressure in the additional list is a core value. It keeps its ref, so stored choices stay valid.
function additionalAt(value: AdditionalLabValue, i: number): OfferedValue {
  const ref = `a${i}`;
  const metric = resolveCoreMetricName(value.name);
  const [core] = metric && OTHER_HALF.has(metric) ? resolveLabValues([{ ...value, metric, confidence: value.confidence ?? 'high' }]) : [];
  return core ? { ref, kind: 'core', value: core } : { ref, kind: 'lab', value };
}

export const offeredValues = (result: Offers): OfferedValue[] => [
  ...(result.values ?? []).map((value, i): OfferedValue => ({ ref: `v${i}`, kind: 'core', value })),
  ...(result.additionalValues ?? []).map(additionalAt),
];

export function valueAt(result: Offers, ref: string): OfferedValue | undefined {
  const i = Number(ref.slice(1));
  const core = ref[0] === 'v' && Number.isInteger(i) ? result.values?.[i] : undefined;
  const lab = ref[0] === 'a' && Number.isInteger(i) ? result.additionalValues?.[i] : undefined;
  return core ? { ref, kind: 'core', value: core } : lab && additionalAt(lab, i);
}

/** For each blood pressure ref, the ref of its other half, `alone` or `unknown` (pressure-readings.ts). */
export function printedMates(result: Offers & Pick<ImportFile['result'], 'unreadValues'>): Map<string, string> {
  const rows = [
    ...offeredValues(result).map(({ ref, kind, value }) => ({ ref, list: ref[0]!, metric: kind === 'core' ? value.metric : '', column: value.recordedAt ?? '' })),
    ...(result.unreadValues ?? []).map((v) => ({ ref: '', list: null, metric: resolveCoreMetricName(v.name) ?? '', column: v.recordedAt ?? '' })),
  ];
  const mates = pressureMates(rows);
  return new Map(rows.flatMap(({ ref, metric }, i) => {
    const mate = mates[i]!;
    return OTHER_HALF.has(metric) ? [[ref, typeof mate === 'number' ? rows[mate]!.ref : mate] as const] : [];
  }));
}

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
  const asCore = !target.asLab && target.named ? coreStored(target.named, row.value, row.unit)?.value : undefined;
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

/** `mate` is set on a blood pressure half (`printedMates`). */
type Info = { file: number; ref: string; mate?: string | undefined; label: string; reasons: UnsureReason[]; rank: 0 | 1 | 2 };
type Sent = Info & { row: BulkRow };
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
    if (!refused) throw new Error('Refused lab needs a reason');
    return { group: 'notSaved', reason: labReason(refused), writes: false, refusal: { lab: refused } };
  });
}

const withoutReplace = ({ correctsId: _, ...row }: BulkRow): BulkRow => row;
const isKept = ({ row }: Sent, held: (slot: string) => Quantity | undefined) => !row.correctsId && held(rowSlot(row)) !== undefined;
const allEqual = (rows: readonly Sent[]) => rows.every(({ row }) => sameReading(slotOf(row).quantity, slotOf(rows[0]!.row).quantity));
const unpaired = ({ mate }: Sent) => mate === 'alone' || mate === 'unknown';

// A printed pair, or a page cut in two: halves alone in their reports join when every unpaired top of the day is
// one number, and every unpaired bottom too. With two different numbers nothing says which one belongs.
function pressurePartners(sent: readonly Sent[]): Map<number, number> {
  const loose = sent.filter(unpaired).sort((a, b) => a.rank - b.rank);
  const firstAlone = (rows: readonly Sent[]) => rows.find(({ mate }) => mate === 'alone');
  return new Map(sent.flatMap((s, i): Array<[number, number]> => {
    if (s.mate === undefined || s.mate === 'unknown') return [];
    const same = loose.filter((other) => rowSlot(other.row) === rowSlot(s.row));
    const others = loose.filter((other) => isOtherHalf(s.row, other.row));
    const partner = s.mate !== 'alone' ? sent.find((other) => other.file === s.file && other.ref === s.mate)
      : firstAlone(same) === s && allEqual(same) && allEqual(others) ? firstAlone(others) : undefined;
    return partner ? [[i, sent.indexOf(partner)]] : [];
  }));
}

// What a reading gives way to: a whole reading first, then halves joined from two reports, then a half beside the
// record. A blood pressure that cannot be saved comes last, so it never holds the day of one that can.
const YIELDS = { whole: 0, joined: 1, besideRecord: 2, refused: 3 };

function standings(sent: readonly Sent[], partners: ReadonlyMap<number, number>, held: (slot: string) => Quantity | undefined, now: string): Array<keyof typeof YIELDS> {
  const saves = (rows: readonly Sent[]) => bulkAppendValues(createEmptyFile({ deviceId: 'review', now }), rows.map(({ row }) => withoutReplace(row)), now).outcomes.every((o) => o === 'written');
  // A half goes beside the record under Replace, or as the day's one number for the half the record misses.
  const besideRecord = (s: Sent, partner: Sent | undefined) => {
    if (refusedAlone(s.row, now)) return false;
    if (s.row.correctsId) return s.mate !== 'unknown' && (!partner || isKept(partner, held));
    const other = slotKey('measurement', OTHER_HALF.get(bulkRowTarget(s.row).metric)!, s.row.recordedAt);
    return !partner && s.mate === 'alone' && !isKept(s, held) && held(other) !== undefined
      && allEqual(sent.filter((same) => unpaired(same) && rowSlot(same.row) === rowSlot(s.row)));
  };
  const own = sent.map((s, i): keyof typeof YIELDS => {
    if (s.mate === undefined) return 'whole';
    const partner = sent[partners.get(i) ?? -1];
    if (partner && saves([s, partner])) return s.mate === 'alone' ? 'joined' : 'whole';
    return besideRecord(s, partner) ? 'besideRecord' : 'refused';
  });
  // Two halves beside the record are not one reading.
  return own.map((standing, i) => (standing === 'besideRecord' && sent.some((s, k) => own[k] === standing && isOtherHalf(sent[i]!.row, s.row)) ? 'refused' : standing));
}

/** Recompute before saving whenever a day, tick, edit or Replace changes. */
export function classifyImportValues(files: readonly ImportFile[], record: RoadmapFile, now: string): ImportClassification {
  const empty = createEmptyFile({ deviceId: 'review', now });
  const sent: Sent[] = [];
  const unsent: Array<Info & { day: string | null }> = [];
  files.forEach(({ result, rows, days }, file) => {
    if (result.classification !== 'lab_report') return;
    const mates = printedMates(result);
    const add = (ref: string, label: string, reasons: UnsureReason[], recordedAt?: string) => {
      const info: Info = { file, ref, mate: mates.get(ref), label, reasons, rank: readingRank(recordedAt, UNDATED_PREVIOUS) };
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
  const indexed = sent.map((item, i) => ({ item, i }));
  const placed = indexed.filter(({ i }) => !alone[i]);
  const held = heldReadings(record);
  const heldEmpty = heldReadings(empty);
  const partners = pressurePartners(sent);
  const standing = standings(sent, partners, held, now);
  const placements = placeReadings(placed.map(({ item: { row, rank }, i }) => {
    const partner = standing[i] === 'whole' || standing[i] === 'joined' ? placed.findIndex((other) => other.i === partners.get(i)) : -1;
    return { ...slotOf(row), rank, edited: row.source === 'lab_import_edited', sent: true, partner: partner < 0 ? undefined : partner, yields: YIELDS[standing[i]!] };
  }), held);
  const places = new Map(placed.map(({ i }, k) => {
    const placement = placements[k];
    if (!placement) throw new Error('Placed reading needs a slot');
    const { place, winner } = placement;
    return [i, { place, winner: winner === undefined ? undefined : placed[winner]?.i }];
  }));
  const loses = (i: number) => places.get(i)?.place === 'duplicate' || places.get(i)?.place === 'hidden';
  const batch = indexed.filter(({ i }) => !loses(i)).sort((a, b) => a.item.rank - b.item.rank || a.i - b.i);

  const groups = new Map<number, Group>();
  const classify = (entries: typeof batch) => {
    const results = groupsOf(entries.map(({ item }) => item), record, held, now);
    entries.forEach(({ i }, k) => {
      const result = results[k];
      if (!result) throw new Error('Each import row needs a group');
      groups.set(i, result);
    });
  };
  const groupOf = (i: number) => {
    const group = groups.get(i);
    if (!group) throw new Error('Import batch needs a group per row');
    return group;
  };
  // A reading never leaves one number beside a saved half the person keeps.
  const splits = (i: number) => {
    const partner = partners.get(i);
    return partner !== undefined && !sent[i]!.row.correctsId && isKept(sent[partner]!, held) && places.get(partner)?.place === 'conflict';
  };
  const refused = new Set(batch.filter(({ i, item }) => item.mate !== undefined && !alone[i] && !isKept(item, held) && (standing[i] === 'refused' || splits(i))));
  classify(batch.filter((entry) => !refused.has(entry)));
  for (const { i, item } of refused) {
    // The words for its own fault or its reading's, as on a day that holds nothing.
    const partner = splits(i) ? undefined : sent[partners.get(i) ?? -1];
    const [group] = groupsOf([item, ...(partner ? [partner] : [])].map(({ row, reasons }) => ({ row: withoutReplace(row), reasons })), empty, held, now);
    groups.set(i, { ...group!, writes: false });
  }
  const label = (s: Info, sentHere: boolean) => ({ file: s.file, ref: s.ref, label: s.label, sent: sentHere });
  const values: ClassifiedValue[] = batch.map(({ i, item }) => ({ ...label(item, true), ...groupOf(i) }));
  sent.forEach((s, i) => {
    if (!loses(i)) return;
    const placement = places.get(i);
    if (!placement) throw new Error('Displaced reading needs a place');
    const { place, winner } = placement;
    const won = winner === undefined ? undefined : groupOf(winner);
    const inherited: Group = place === 'hidden' || !won ? { group: 'notSaved', reason: 'sameDay', writes: false }
      : won.writes || won.group === 'saved' ? { group: 'saved', writes: false, duplicate: true } : { ...won, writes: false, copy: true };
    values.push({ ...label(s, true), ...inherited } as ClassifiedValue);
  });

  const preview = (u: Info & { day: string | null }): BulkRow | null => {
    const file = files[u.file];
    if (!file) throw new Error('Preview needs a source file');
    const edited = file.options?.[u.ref]?.edited;
    return importRow(file.result, u.ref, u.day ?? PROBE_DAY, edited ? { edited } : {});
  };
  // Preview a blood pressure half with the other half of its own reading.
  const otherHalf = (u: Info): BulkRow | null | undefined => {
    const isMate = (v: Info) => v.file === u.file && v.ref === u.mate;
    const waiting = unsent.find(isMate);
    return sent.find(isMate)?.row ?? (waiting && preview(waiting));
  };
  for (const u of unsent) {
    const row = preview(u)!;
    const half = otherHalf(u);
    const probe = [{ row, reasons: [...u.reasons] }, ...(half ? [{ row: half, reasons: [] }] : [])];
    const [g] = u.day ? groupsOf(probe, record, held, now) : groupsOf(probe, empty, heldEmpty, now);
    if (!g) throw new Error('Preview needs a group');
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
  return { values, rows: batch.filter(({ i }) => groupOf(i).writes).map(({ item }) => item.row) };
}

export const documentKind = (t: string): DocumentType => ((DOCUMENT_TYPES as readonly string[]).includes(t) ? t as DocumentType : 'other');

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
