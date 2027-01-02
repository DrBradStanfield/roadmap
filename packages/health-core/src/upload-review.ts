import { UNDATED_PREVIOUS } from './lab-extraction';
import { classifyImportValues, importRow, isOfferedRef, offeredValues, PROBE_DAY, reportImportFile, rowSlot, valueAt, valueDays, type ClassifiedValue, type ImportClassification, type ImportFile } from './import-review';
import { validDay } from './record-edits';
import { slotIndex, bulkAppendValues, type BulkRow } from './record-edits-bulk';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { transition, uploadFileName, type UploadFile, type UploadState } from './upload-flow';
import { reviewFlags, type ReviewFlags } from './upload-rules';

type ReadFile = UploadFile & { status: Extract<UploadFile['status'], { s: 'read' }> };

// Only for parallel arrays built together. A missing partner cannot be skipped on Save.
export function reviewAt<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new TypeError('Missing upload review item');
  return item;
}

export interface UploadReview {
  // Read lab reports in picked order, indexed by classification.values[i].file.
  labFiles: Array<{
    fileId: string; name: string; day: string | null;
    ticked: string[];
    // Replace still targets the held row or is waiting for a day.
    replacing: string[];
    // While the report needs a day, none of it saves.
    needsDay: boolean; needsTestDay: boolean; needsPreviousDay: boolean; needsColumnDay: boolean;
    days: Readonly<Record<string, string | null>>;
    waits: string[];
    previousMonth: string | null;
  }>;
  classification: ImportClassification;
  // Rows in Save's order.
  rowsByFile: Map<string, BulkRow[]>;
  // Held row id by <file index>:<ref>.
  held: Map<string, string>;
}

// lab means another lab value, not a core value.
export interface ReviewedValue { file: string; ref: string; lab: boolean }

// Pass what the reviewed page would write to saveStarted so Save can name each value it skips.
export function reviewedWrites(review: UploadReview): ReviewedValue[] {
  // Written values must stay in the order of rows.
  return review.classification.values.filter((v) => v.sent && v.writes)
    .map((v, k) => ({ file: reviewAt(review.labFiles, v.file).fileId, ref: v.ref, lab: reviewAt(review.classification.rows, k).kind === 'lab' }));
}

export function lostReplaces(review: UploadReview, s: UploadState): Array<{ id: string; ref: string }> {
  return readFiles(s).flatMap((f) => {
    const lab = review.labFiles.find((l) => l.fileId === f.id);
    return lab ? Object.keys(f.status.choices.replace).filter((ref) => !lab.replacing.includes(ref)).map((ref) => ({ id: f.id, ref })) : [];
  });
}

// The review can be reused only when no Replace was dropped.
export function dropLostReplaces(s: UploadState, record: RoadmapFile, now: string): { state: UploadState; review?: UploadReview } {
  if (!choosesReplace(s)) return { state: s };
  const review = uploadReview(s, record, now);
  const lost = lostReplaces(review, s);
  return lost.length ? { state: transition(s, { type: 'replacesLost', lost }).state } : { state: s, review };
}

export const choosesReplace = (s: UploadState) => readFiles(s).some((f) => Object.keys(f.status.choices.replace).length > 0);

export const readFiles = (s: UploadState): ReadFile[] =>
  ('files' in s ? s.files : []).filter((f): f is ReadFile => f.status.s === 'read');
export const isLabReport = (f: ReadFile) => f.status.extraction.classification === 'lab_report';

export function previousDay(pick: string | null, reportDay: string | null, now: string): string | null {
  const day = validDay(pick ?? undefined, { now });
  return day && (!reportDay || day.slice(0, 10) < reportDay.slice(0, 10)) ? day : null;
}

function importFile(f: ReadFile, now: string, holderOf: (row: BulkRow) => string | undefined, flags: ReviewFlags) {
  const { choices } = f.status;
  const day = validDay(choices.testDay ?? f.status.extraction.reportDate ?? undefined, { now });
  const picks = columnPicks(choices.columnDays, day, now);
  const result = f.status.extraction as ImportFile['result'];
  const undatedDay = previousDay(choices.previousDay, day, now);
  // own is the printed day, even after a column pick.
  const offered = offeredValues(result).map(({ ref, value }) => ({ ref, own: value.recordedAt, waits: value.recordedAt !== undefined && picks.waiting.has(value.recordedAt) }));
  const ticked = offered.filter(({ ref }) => choices.ticks[ref] ?? true);
  // Lab refusals only. A core value out of range still asks for the day because it can be corrected.
  const edited = (ref: string) => (choices.edits[ref] !== undefined ? { edited: { value: choices.edits[ref] } } : {});
  const refusedAnyDay = (ref: string) => {
    const row = importRow(result, ref, PROBE_DAY, edited(ref));
    return !!row && bulkAppendValues(createEmptyFile({ deviceId: 'review', now }), [row], now).refused.length > 0;
  };
  const needsTestDay = day === null && ticked.some((v) => v.own === undefined && !refusedAnyDay(v.ref));
  const needsPreviousDay = undatedDay === null && ticked.some((v) => v.own === UNDATED_PREVIOUS);
  const needsColumnDay = ticked.some((v) => v.waits && !refusedAnyDay(v.ref));
  const needsDay = needsTestDay || needsPreviousDay || needsColumnDay;
  const waits = new Set(offered.filter((v) => v.waits).map((v) => v.ref));
  const days = valueDays(result, day, undatedDay, picks);
  const replaces = (ref: string) => {
    const target = choices.replace[ref];
    // With no day yet there is no slot to judge a Replace on. Keep it chosen.
    if (target && (waits.has(ref) || days[ref] === null)) return target;
    const row = target && days[ref] ? importRow(result, ref, validDay(days[ref]!, { now }) ?? days[ref]!) : null;
    return row && holderOf(row) === target ? target : undefined;
  };
  // Keep a stale target on the row so the write refuses it and never turns it into a new row.
  const options = Object.fromEntries(offered.map(({ ref }) => {
    const correctsId = choices.replace[ref];
    return [ref, { ...(correctsId ? { correctsId } : {}), ...edited(ref) }];
  }));
  const sent = reportImportFile(result, needsDay ? [] : ticked.map((v) => v.ref), day, now, undatedDay, options, picks);
  const file = flags.previewEdits ? { ...sent, options } : sent;
  const undatable = offered.filter((v) => v.own !== undefined && v.own !== UNDATED_PREVIOUS && validDay(v.own, { now }) === null).map((v) => v.ref);
  return { file, day, days, waits: [...waits], ticked: ticked.map((v) => v.ref), needsDay, needsTestDay, needsPreviousDay, needsColumnDay, replacing: offered.filter(({ ref }) => replaces(ref)).map((v) => v.ref), undatable };
}

function columnPicks(columnDays: Readonly<Record<string, string>> | undefined, reportDay: string | null, now: string) {
  const moving = new Map<string, string>();
  const waiting = new Set<string>();
  for (const [printed, pick] of Object.entries(columnDays ?? {})) {
    if (!validDay(printed, { now })) continue;
    const day = previousDay(pick, reportDay, now);
    if (day) moving.set(printed, day);
    else waiting.add(printed);
  }
  return { moving, waiting };
}

function ownReading(v: ClassifiedValue, file: ReturnType<typeof importFile>): ClassifiedValue {
  if (file.undatable.includes(v.ref)) return { file: v.file, ref: v.ref, label: v.label, sent: false, writes: false, group: 'notSaved', reason: valueAt(file.file.result, v.ref)?.kind === 'core' ? 'futureCoreDay' : 'futureDay' };
  return v;
}

// Recompute after answered, chose or a record change. Pass the same result to the view and the plan.
export function uploadReview(s: UploadState, record: RoadmapFile, now: string): UploadReview {
  const labs = readFiles(s).filter(isLabReport);
  const slots = slotIndex(record);
  const holderOf = (row: BulkRow) => slots.get(rowSlot(row))?.id;
  const flags = reviewFlags(s.platform);
  const built = labs.map((f) => ({ f, ...importFile(f, now, holderOf, flags) }));
  const classified = classifyImportValues(built.map((b) => b.file), record, now);
  // A row holding typed text keeps its slot so no sibling moves. It blocks Save and is never written.
  const holds = (v: ClassifiedValue) => reviewAt(labs, v.file).status.choices.typed?.[v.ref] !== undefined;
  const sentWritten = classified.values.filter((v) => v.sent && v.writes);
  const classification = {
    values: classified.values.map((v) => (isOfferedRef(v.ref) ? ownReading(v.writes && holds(v) ? { ...v, writes: false } : v, reviewAt(built, v.file)) : v)),
    rows: classified.rows.filter((_, k) => !holds(reviewAt(sentWritten, k))),
  };
  const written = classification.values.filter((v) => v.sent && v.writes);
  const rowsByFile = new Map<string, BulkRow[]>();
  classification.rows.forEach((row, k) => {
    const id = reviewAt(labs, reviewAt(written, k).file).id;
    const rows = rowsByFile.get(id);
    if (rows) rows.push(row);
    else rowsByFile.set(id, [row]);
  });
  const held = new Map<string, string>();
  for (const v of classification.values) {
    if (v.copy || v.group !== 'unsure' || !v.reasons.includes('conflict')) continue;
    const { file } = reviewAt(built, v.file);
    const day = file.days[v.ref];
    const row = day ? importRow(file.result, v.ref, day) : null;
    const holder = row && holderOf(row);
    if (holder) held.set(`${v.file}:${v.ref}`, holder);
  }
  return {
    labFiles: built.map(({ f, day, days, waits, ticked, replacing, needsDay, needsTestDay, needsPreviousDay, needsColumnDay }) => ({
      fileId: f.id, name: uploadFileName(f), day, days, waits, ticked, replacing,
      needsDay, needsTestDay, needsPreviousDay, needsColumnDay,
      previousMonth: [...(f.status.extraction.values ?? []), ...(f.status.extraction.additionalValues ?? [])].find((v) => v.printedMonth)?.printedMonth ?? null,
    })),
    classification,
    rowsByFile,
    held,
  };
}
