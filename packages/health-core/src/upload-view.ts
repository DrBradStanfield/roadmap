/**
 * The upload's drawable view (design sections 1 and 4; US-52 AC8c, US-13 AC13, AC14, US-12
 * AC26 to AC28): every string resolved and every count made here, so the web and the iPhone
 * draw it and send events, and neither counts. Known files are only counted. The Save label
 * counts what the plan writes, from the same classification (upload-review.ts).
 *
 * Cost: the classification is the caller's (`uploadReview`); the view and its plan are passes
 * over the files and the classified values, linear in each, plus one scan of the record's
 * documents for held rows.
 */
import { DOCUMENT_TYPES, type DocumentType } from './validation';
import { documentKind, IMPORT_REVIEW_TEXT, isCoreRef, isOfferedRef, KIND_WORDS, NOT_SAVED_TEXT, notSavedGroups, valueAt, type ClassifiedValue, type NotSavedReason, type UnsureReason } from './import-review';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { effectiveComparator, isReadableRow } from './readable-rows';
import { type MetricType } from './units';
import { getDisplayLabel } from './units-display';
import { cellFromSI, cellLabel, limitCellText, type CellUnit } from './cell-unit';
import { finerSides, printedSide, shownSide, type ConflictSide } from './conflict-text';
import { cellUnitFor } from './record-display-units';
import { isCoreRow } from './core-rows';
import { shownValue, type ShownValue } from './cell-input';
import { filesCounted, inFlight, RETRYABLE, saveEnabled, uploadFileName, type FileStatus, type SaveOutcome, type UploadFile, type UploadState } from './upload-flow';
import { labReadFound, planIsEmpty, uploadSavePlan, type UploadSavePlan } from './upload-plan';
import { readFiles, reviewedWrites, type ReviewedValue, type UploadReview } from './upload-review';
import { failLine, FILE_NOTICE_TEXT, FIX_ERRORS_TEXT, longDate, REFUSED_TEXT, REVIEW_CELL_TEXT, UNREADABLE_VALUE_TEXT, UPLOAD_TEXT } from './upload-text';
import { UNDATED_PREVIOUS, type UnifiedExtractionResult } from './lab-extraction';
import { withComparator } from './lab-limits';
import { candidates } from './upload-candidates';
import { validDay } from './record-edits';
import type { UploadPlatform } from './upload-rules';

/**
 * `ticked`: the tick shown now, ticked unless cleared. `replaces`: a conflict's held row,
 * for `ChoiceChange` replace; null when there is nothing to replace. `replacing`: the Replace
 * control is on and still aimed at that row; `conflict` then says what Save will do. `error`: a
 * selected core value Save leaves out, in the write's words; it blocks nothing (US-13 AC27).
 */
export interface ValueRow {
  fileId: string; ref: string; label: string; reasons: UnsureReason[]; conflict: string | null;
  ticked: boolean; replaces: string | null; replacing: boolean; error: string | null;
  /** Added for the iPhone's page (design PR 15), additive: the value as the report printed it, its
   *  limit sign kept ("< 0.6"), and its unit; the extractor's own question (data from the read);
   *  `unitNote` when the read guessed the unit; the day it will be saved on (its own, else its
   *  report's; YYYY-MM-DD, null while the report waits for one) and that day as the web writes it;
   *  the Replace control's word and spoken name, and `held`, the value the record holds that day
   *  (number and unit as stored, or the words for a value no reader can read), when there is one. */
  value?: string; unit?: string; question?: string | null; unitNote?: string | null; day?: string | null; dayLine?: string | null;
  replace?: string | null; replaceLabel?: string | null; held?: string | null;
  /** An equal reading of this upload is on the same test and day: this one is not written, and Replace lives only on that one. */
  copy?: string | null;
  /** Added for the web's list (web list PR 1a), additive: Save writes this row (sent and written; while saving, only what
   *  the press promised, `reviewed`); and, given the person's units (`uploadView`'s `unitOf`), its number in them. */
  saves: boolean;
  shown?: ShownValue;
}
/** A day control's key, one per day source of a file, never holding the day itself: the test's, the undated previous
 *  column's, or a dated previous column's by the day it printed. A blocker's `at` names one, or a row (`fileId:ref`). */
export const dayKey = (fileId: string, source: 'test' | 'previous' | `printed:${string}`) => `${fileId}|${source}`;
export type UploadSection =
  /** `choose`: the button that opens the day picker; no day is assumed (design PR 15). `chosen`: the
   *  day the person picked (YYYY-MM-DD), so the section stays, showing it, to be changed. `key`: its control (`dayKey`). */
  | { kind: 'undated'; key: string; fileId: string; title: string; label: string; name: string; choose?: string; chosen?: string | null }
  /** An undated previous column's day (US-12 AC14; web only): a day in `month` (YYYY-MM) before
   *  `before`, when known. Its words: upload-text.ts `DAY_CONTROL_TEXT` (the web's list carries them, `uploadList`). */
  | { kind: 'undatedPrevious'; key: string; fileId: string; name: string; month: string | null; before: string | null }
  | { kind: 'unsure'; title: string; footer: string; rows: ValueRow[] }
  | { kind: 'failed'; title: string; rows: Array<{ fileId: string; name: string; line: string }>; retry: string | null }
  | { kind: 'notSaved'; title: string; lines: string[]; footer: string };

export interface UploadView {
  /** Null once nothing is in flight. `zip`: the ZIP being opened, while one is. */
  progress: { done: number; total: number; line: string; zip: string | null } | null;
  summary: string;
  sections: UploadSection[];
  /** Hidden behind Show all. */
  sure: { line: string; showAll: string; rows: ValueRow[]; hide?: string } | null;
  /** Additive for the iPhone (design PR 15): `kinds`, each document type with its word, for the kind
   *  choice; a row's `kindKey` and machine `day` (YYYY-MM-DD, null when none); the date buttons' words. */
  documents: {
    line: string; rows: Array<{ fileId: string; title: string; kind: string; date: string; dateKnown: boolean; kindKey?: DocumentType; day?: string | null }>;
    kinds?: Array<{ key: DocumentType; word: string }>; setDate?: string; removeDate?: string;
  } | null;
  /** The "Files" list. `notFullyRead`: the file at rest was not fully read (`fileReason`), so its reason is on this
   *  row, or in `notices` where the screen draws them; a done screen may show only these rows. */
  files: { row: string; rows: Array<{ fileId: string; name: string; status: string; notFullyRead: boolean }> };
  /** A read file's soft reasons (cut short, nothing in it), only where the screen draws notices beside the Files rows
   *  (FILE_REASON_DRAWN): there the row reads "Read". Invariant (US-12 AC9): on every screen, each file refused, failed or
   *  stopped, and each read file cut short or with nothing in it, shows its one reason exactly once over the channels that
   *  screen draws; any other file (read in full, already in the record, in flight) shows none. The one exception: the
   *  iPhone's review names a failed file in its failed section (with Try again) and again in its collapsed Files row. */
  notices: Array<{ fileId: string; name: string; line: string }>;
  /** `error`: a failed save's message; Save then retries. `blockers`: each thing Save waits on (`saveBlockers`), with the
   *  control that removes it; `why` is the first, or what else holds Save. */
  save: { label: string; enabled: boolean; why: string | null; error: string | null; blockers: Blocker[] };
  stop: { label: string } | null;
  /** The done screen's lines. `skipped`: reviewed values another writer beat to their slot (US-12 AC6a).
   *  `notSaved`: values the final commit refused, one line per reason in the review's words. */
  done: { line: string; archived: string | null; unstored: string | null; skipped: string[]; notSaved: string[] } | null;
  /** Values the record already holds, equal, on their day: counted, as the web's old review counted them (ReviewTable.tsx). */
  alreadySaved?: string | null;
  /** What this page shows as to be written (upload-review `reviewedWrites`): the app sends it back, as drawn, on
   *  `saveStarted`, and Save writes nothing else (owner ruling 2026-11-20, US-13 AC23). */
  reviewed?: ReviewedValue[];
  /** Additive for the iPhone (design PR 15), so its page holds no mode: the machine's phase; a whole
   *  run's refusal in the web's words; whether Close may leave (not while saving); the word for
   *  Done and a picker's confirm. */
  phase?: UploadState['phase'];
  refused?: string | null;
  closeEnabled?: boolean;
  doneLabel?: string;
  /** The review's choices can be changed: open, or after a failed Save; never while saving. */
  editable?: boolean;
}

/** One thing Save waits on, in the view's words, and the key of the row (`fileId:ref`) or day control that removes it. */
export interface Blocker { why: string; at: string }

const READING: readonly FileStatus['s'][] = ['converting', 'sending'];
const AT_REST: readonly FileStatus['s'][] = ['known', 'refused', 'read', 'failed', 'stopped'];

/** The channels each screen draws a file's reason in (US-12 AC9): the Files rows, the notices beside them, the failed
 *  section. 'done' once saved, else 'review'. The web's from widget-src UploadList.tsx as the list mount draws it; the
 *  phone's is a declared claim about ios UploadReviewView.swift, which nothing here checks. */
export const FILE_REASON_DRAWN: Record<UploadPlatform, Record<'review' | 'done', ReadonlyArray<'files' | 'notices' | 'failed'>>> = {
  web: { review: ['files'], done: ['files'] },
  phone: { review: ['failed', 'notices', 'files'], done: ['files'] },
};

/** A read file's soft reasons, in order: cut short, then nothing in it. Never for a file not read: it never was, so
 *  "only its first part was read" would be false. */
function softReasons(f: UploadFile): string[] {
  if (f.status.s !== 'read') return [];
  return [f.pages?.truncated ? FILE_NOTICE_TEXT.truncated : null, emptyRead(f)].filter((l): l is string => l !== null);
}

/**
 * Why a file at rest was not fully read, in existing words (US-12 AC9), or null: read in full, still in flight, or already
 * in the record ("Already in your record" is a status, like "Read", not a reason). Hard reasons (refused, failed, stopped)
 * are its status words; a read file's soft ones join with a space.
 */
export function fileReason(f: UploadFile, s: UploadState): string | null {
  const status = f.status;
  switch (status.s) {
    case 'refused': case 'failed': case 'stopped': return statusWords(status, s);
    case 'read': return softReasons(f).join(' ') || null;
    case 'known': case 'unlisted': case 'listing': case 'waiting': case 'hashing': case 'hashed': case 'converting': case 'ready': case 'sending': return null;
    default: {
      const unknown: never = status;
      throw new Error(`fileReason: no rule for status ${(unknown as FileStatus).s}`);
    }
  }
}

function statusWords(status: FileStatus, s: UploadState): string {
  switch (status.s) {
    case 'known': return UPLOAD_TEXT.statusKnown;
    case 'refused': return UPLOAD_TEXT.statusRefused(status.verdict, status.more);
    case 'read': return UPLOAD_TEXT.statusRead;
    case 'failed': return failLine(status, s.platform, s.reader);
    case 'stopped': return UPLOAD_TEXT.stoppedLine;
    default: return READING.includes(status.s) ? UPLOAD_TEXT.statusReading : UPLOAD_TEXT.statusWaiting;
  }
}

/** A value printed in the undated previous column. */
const undatedValue = (f: ReturnType<typeof readFiles>[number] | undefined, ref: string) => !!f && valueAt(f.status.extraction, ref)?.value.recordedAt === UNDATED_PREVIOUS;

/** "18 files: 7 already in your record, 8 clinic letters, 3 lab reports"; all known has its own line. */
function summary(files: readonly UploadFile[], plan: UploadSavePlan, labReports: number): string {
  const known = files.filter((f) => f.status.s === 'known').length;
  if (files.length > 0 && known === files.length) return UPLOAD_TEXT.allKnown;
  const kinds = new Map<DocumentType, number>();
  for (const { fields } of plan.documents) {
    const kind = documentKind(fields.documentType);
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  return UPLOAD_TEXT.summaryFiles(filesCounted(files), [
    ...(known ? [UPLOAD_TEXT.partKnown(known)] : []),
    ...DOCUMENT_TYPES.filter((k) => kinds.has(k)).map((k) => UPLOAD_TEXT.partDocuments(k, kinds.get(k)!)),
    ...(labReports ? [UPLOAD_TEXT.partLabReports(labReports)] : []),
  ]);
}

/** Files done of the files to read: a file refused before any read is never counted (US-12 AC39). */
function progress(s: UploadState, picked: readonly UploadFile[]): UploadView['progress'] {
  if (inFlight(s) === 0) return null;
  const files = picked.filter((f) => f.status.s !== 'refused');
  const done = files.filter((f) => AT_REST.includes(f.status.s)).length;
  const zip = files.find((f) => f.zip !== undefined && !AT_REST.includes(f.status.s))?.zip;
  const members = zip === undefined ? [] : files.filter((f) => f.zip === zip);
  return {
    done, total: files.length, line: UPLOAD_TEXT.progressFiles(done, files.length),
    zip: zip === undefined ? null : UPLOAD_TEXT.progressZip(zip, members.filter((f) => AT_REST.includes(f.status.s)).length, members.length),
  };
}

/**
 * A read value as the report printed it: the
 * number with its limit sign, its unit, the extractor's question, a note when the read guessed the
 * unit, and the day it saves on: the one the review files it on (`days`, upload-review.ts `importFile`: its own, its
 * report's, or the day picked for its column, US-13 AC24, AC25), none while it has none. A printed own day that is no
 * real past day is never saved; its row shows the report's (`reportDay`). The number shown is the printed
 * one, so the web's "Printed:" line (shown only when the two differ) never applies.
 */
function printedFacts(x: UnifiedExtractionResult | undefined, ref: string, day: string | null | undefined, reportDay: string | null, now: string, edit: number | undefined) {
  const at = x && valueAt(x, ref);
  if (!at) return {};
  const own = at.value;
  const coreValue = at.kind === 'core' ? at.value : null;
  const number = at.kind === 'core' ? at.value.displayValue : at.value.value;
  // An edited number is what Save writes (`importRow`): a core value in its SI unit, a lab in its own, no limit sign.
  return {
    value: edit !== undefined ? String(edit) : withComparator(String(number), own.comparator),
    unit: edit !== undefined && coreValue ? getDisplayLabel(coreValue.metric as MetricType, 'si') : at.kind === 'core' ? at.value.displayUnit : at.value.unit,
    question: own.question ?? null,
    unitNote: coreValue?.unitGuessed ? REVIEW_CELL_TEXT.checkUnit : null,
    day: savesOn(day, reportDay, now),
  };
}

/** The day a value saves on, from the day the review files it on: none while it has none; an own day that is no real past
 *  day shows its report's (`printedFacts`). */
export const savesOn = (day: string | null | undefined, reportDay: string | null, now: string): string | null =>
  day == null ? null : validDay(day, { now })?.slice(0, 10) ?? reportDay?.slice(0, 10) ?? null;

/** A held row as readers show it: its number with the limit sign this build reads in it (an older build's
 *  copied sign on a correction left out, US-12 AC20) and its unit; never a row no reader can read (US-65 AC3). A core
 *  value or vital reads as its grid cell, in `unitOf`'s unit (the record's units when none is given, US-13 AC3a). */
export function heldText(row: FileMeasurement | FileLabValue | undefined, record: RoadmapFile, unitOf = (m: MetricType) => cellUnitFor(record, m)): string | null {
  if (!row) return null;
  if (!isReadableRow('metricType' in row ? 'measurements' : 'labValues', row)) return UNREADABLE_VALUE_TEXT;
  const core = heldSide(row, record, unitOf);
  if (core) return `${core.text} ${core.unit}`;
  return [withComparator(String(row.value), comparatorOf(row, record)), (row as FileLabValue).unit].filter(Boolean).join(' ');
}

const comparatorOf = (row: FileMeasurement | FileLabValue, record: RoadmapFile) =>
  'metricType' in row ? effectiveComparator(record.measurements, row) : effectiveComparator(record.labValues, row);

/** A saved core value or vital as its grid cell reads it, in `unitOf`'s unit (US-13 AC3a); null for another lab test or a row no reader reads. */
export function heldSide(row: FileMeasurement | FileLabValue | undefined, record: RoadmapFile, unitOf = (m: MetricType) => cellUnitFor(record, m)): ConflictSide | null {
  if (!row || !isReadableRow('metricType' in row ? 'measurements' : 'labValues', row) || !('metricType' in row || isCoreRow(row))) return null;
  const metric = ('metricType' in row ? row.metricType : row.metricName) as MetricType;
  const comparator = comparatorOf(row, record) ?? null;
  return { text: limitCellText(metric, row.value, unitOf(metric), comparator), unit: cellLabel(metric, unitOf(metric)), value: cellFromSI(metric, row.value, unitOf(metric)), comparator };
}

/** `promised`: while saving, what the press promised (`reviewed`), by `fileId:ref`; null when every written row saves. */
const valueRow = (review: UploadReview, reads: Map<string, ReturnType<typeof readFiles>[number]>, rows: Map<string, FileMeasurement | FileLabValue>, record: RoadmapFile, now: string,
  promised: Set<string> | null, unitOf: ((metric: MetricType) => CellUnit) | undefined) =>
  (v: ClassifiedValue): ValueRow => {
    const lab = review.labFiles[v.file];
    const read = reads.get(lab.fileId);
    const edit = read?.status.choices.edits[v.ref];
    const facts = printedFacts(read?.status.extraction, v.ref, lab.days[v.ref], lab.day, now, edit);
    const heldId = review.held.get(`${v.file}:${v.ref}`);
    const dayLine = facts.day ? longDate(facts.day) ?? facts.day : null;
    const at = read ? valueAt(read.status.extraction, v.ref) : undefined;
    const row = rowOf(review, v);
    const shown = unitOf && at ? shownValue(at, edit, at.kind === 'core' ? unitOf(at.value.metric as MetricType) : 'si', read?.status.choices.editUnits?.[v.ref]) : undefined;
    // US-13 AC3b: both sides one decimal finer when they would read the same: the person's unit's number, else the printed one.
    const finer = finerSides(shown && at ? (read?.status.choices.typed?.[v.ref] ? null : shownSide(shown, at, edit)) : printedSide(at, edit, record), heldSide(heldId ? rows.get(heldId) : undefined, record, unitOf));
    return { ...facts, dayLine, ...row,
      ...(finer && !shown ? { value: finer.text } : {}),
      replace: heldId ? REVIEW_CELL_TEXT.replace : null,
      replaceLabel: heldId && dayLine ? REVIEW_CELL_TEXT.replaceLabel(v.label, dayLine) : null,
      held: finer?.saved ?? heldText(heldId ? rows.get(heldId) : undefined, record, unitOf),
      // A refused copy says only why, as the web's refused row; one in a conflict keeps its caption, as the web's copy row
      // (owner, 2026-12-07).
      copy: v.copy && !(row.error && !row.reasons.includes('conflict')) ? NOT_SAVED_TEXT.sameDay : null,
      saves: v.sent && v.writes && (!promised || promised.has(`${lab.fileId}:${v.ref}`)),
      ...(shown ? { shown: finer ? { ...shown, text: finer.text, number: finer.number } : shown } : {}),
    };
  };

const rowOf = (review: UploadReview, v: ClassifiedValue, refused = refusedRow(review)(v)) => ({
  fileId: review.labFiles[v.file].fileId, ref: v.ref, label: v.label,
  reasons: v.group === 'unsure' ? v.reasons : [],
  // A copy of another reading has nothing to resolve: it shows its own caption (`copy`), never a conflict line. A row
  // Save leaves out says why (`error`), never that it replaces, as the web's list says it (US-13 AC27).
  conflict: !v.copy && v.group === 'unsure' && v.reasons.includes('conflict') && !refused
    ? (replacingOf(review, v) ? UPLOAD_TEXT.replaces : IMPORT_REVIEW_TEXT.conflictKept) : null,
  ticked: review.labFiles[v.file].ticked.includes(v.ref),
  replaces: review.held.get(`${v.file}:${v.ref}`) ?? null,
  replacing: replacingOf(review, v),
  // A copy of a refused reading shows its winner's refusal, as the web's list does (owner, 2026-12-07, reversing the pin
  // of 2026-11-21 that showed the caption alone).
  error: refused && v.refusal && 'measurement' in v.refusal ? v.refusal.measurement.message : null,
});

/** A copy is never written, so its Replace, if one was chosen, does nothing (`copy`). */
const replacingOf = (review: UploadReview, v: ClassifiedValue) => !v.copy && review.labFiles[v.file].replacing.includes(v.ref);

/**
 * A selected core value the write refuses shows the write's words on its row: sent, not written, and out of its range or
 * otherwise refused (a same-day loser is not an error). It blocks nothing: Save leaves it out (US-13 AC27). A copy's
 * conflict is its winner's, refused under the winner's Replace (owner, 2026-12-07).
 */
const refusedRow = (review: UploadReview) => (v: ClassifiedValue) => isCoreRef(v.ref) && v.sent && !v.writes
  && (v.group === 'unsure' ? v.reasons.includes('outOfRange') && (!v.reasons.includes('conflict') || !!v.copy || replacingOf(review, v)) : v.group === 'notSaved' && v.reason !== 'sameDay');

/** Each reason once, naming its tests, as "Not saved" names them in the review (NOT_SAVED_TEXT); then each own line once. */
function refusedLines(refused: NonNullable<SaveOutcome['refused']>): string[] {
  const byReason = new Map<NotSavedReason, string[]>();
  const lines = new Set<string>();
  for (const r of refused) {
    if ('line' in r) { lines.add(r.line); continue; }
    const labels = byReason.get(r.reason) ?? [];
    if (!labels.includes(r.label)) byReason.set(r.reason, [...labels, r.label]);
  }
  return [...[...byReason].map(([reason, labels]) => `${labels.join(', ')}: ${NOT_SAVED_TEXT[reason]}`), ...lines];
}

/** A document's date as its row writes it: in words, else "No date". */
export const documentDateLine = (date: string | null): string => (date && longDate(date.slice(0, 10))) ?? UPLOAD_TEXT.noDate;

/** "Saving..." while it saves, on every platform (US-12 AC6), else what Save will write. */
export function saveLabel(s: UploadState, plan: UploadSavePlan): string {
  if (s.phase === 'saving') return UPLOAD_TEXT.saving;
  const { values, documents, originals } = plan.counts;
  return values || documents || !originals ? UPLOAD_TEXT.saveBoth(values, documents) : UPLOAD_TEXT.saveOriginals(originals);
}

/** A read file with nothing in it, as the web says it (useUploadFlow `finish`): a document alone, or nothing found. */
function emptyRead(f: UploadFile): string | null {
  if (f.status.s !== 'read') return null;
  const x = f.status.extraction;
  const lab = x.classification === 'lab_report';
  if (lab && labReadFound(x)) return null;
  if (!lab && x.document) return null;
  return x.document ? FILE_NOTICE_TEXT.documentOnly : FILE_NOTICE_TEXT.noValues;
}

function save(s: UploadState, plan: UploadSavePlan, review: UploadReview): UploadView['save'] {
  const label = saveLabel(s, plan);
  const blockers = s.phase === 'open' || s.phase === 'saveFailed' ? saveBlockers(review, s) : [];
  const blocked = blockers[0]?.why ?? (planIsEmpty(plan) ? UPLOAD_TEXT.saveNothing : null);
  // After a failed Save, Save tries again, unless the record changed meanwhile so that it would refuse, or it would write
  // nothing (every row refused, US-13 AC27): then it waits, saying why.
  if (s.phase === 'saveFailed') return { label, enabled: blocked === null, why: blocked, error: s.message, blockers };
  if (s.phase !== 'open') return { label, enabled: false, why: null, error: null, blockers };
  const waiting = inFlight(s);
  const why = waiting ? UPLOAD_TEXT.saveWait(waiting) : blocked;
  return { label, enabled: saveEnabled(s) && why === null, why, error: null, blockers };
}

/**
 * What Save waits on, each once with the control that removes it: a value that blocks (upload-candidates.ts: held typed
 * text; a refused value never waits, US-13 AC27) at its row, a report still waiting for a day at that day's control (no report is ever
 * skipped by Save). A dated previous column waits by the day it printed (`printed:<day>`), for each ticked value of it in
 * `waits` the write could take (US-13 AC24). Sent rows first, then days, then rows not sent: the first says `why`.
 */
export function saveBlockers(review: UploadReview, s: UploadState): Blocker[] {
  const choose = (fileId: string, source: Parameters<typeof dayKey>[1]) => ({ why: UPLOAD_TEXT.chooseDay, at: dayKey(fileId, source) });
  const values = candidates(review, s);
  const fix = (sent: boolean) => values.filter((c) => c.blocks && c.v.sent === sent).map((c) => ({ why: FIX_ERRORS_TEXT, at: `${c.fileId}:${c.ref}` }));
  const all = [
    ...fix(true),
    ...review.labFiles.flatMap((f, i) => [
      ...(f.needsTestDay ? [choose(f.fileId, 'test')] : []),
      ...(f.needsPreviousDay ? [choose(f.fileId, 'previous')] : []),
      // A value the write refuses whatever its day sits under Not saved and holds up no column (`needsColumnDay`).
      ...(f.needsColumnDay ? values.filter((c) => c.file === i && c.ticked && f.waits.includes(c.ref) && c.v.group !== 'notSaved')
        .map((c) => choose(f.fileId, `printed:${c.at.value.recordedAt}`)) : []),
    ]),
    ...fix(false),
  ];
  return all.filter((b, i) => all.findIndex((o) => o.at === b.at) === i);
}

/**
 * Why Save may not write this review, in the view's words, or null: the first of `saveBlockers`. The save itself refuses
 * on the same rule (upload-save.ts), so nothing is written past it.
 */
export const saveBlocked = (review: UploadReview, s: UploadState): string | null => saveBlockers(review, s)[0]?.why ?? null;

/**
 * `review`: the caller's `uploadReview`, the same one it hands `uploadSavePlan`, so the screen
 * counts what Save writes. `cloudConnected`: originals are stored, and counted, only with a cloud. `unitOf`: the unit
 * the person reads each core value in (the web's); without it no row has `shown`.
 */
export function uploadView(s: UploadState, record: RoadmapFile, now: string, review: UploadReview, cloudConnected: boolean, unitOf?: (metric: MetricType) => CellUnit): UploadView {
  const plan = uploadSavePlan(s, record, now, review, cloudConnected);
  const files = 'files' in s ? s.files : [];
  const values = review.classification.values;
  const readById = new Map(readFiles(s).map((f) => [f.id, f]));
  // Read only for a conflict's held row: no conflict, no index.
  const rowsById = new Map<string, FileMeasurement | FileLabValue>(review.held.size ? [...record.measurements, ...record.labValues].map((r) => [r.id, r]) : []);
  const promised = s.phase === 'saving' && s.reviewed ? new Set(s.reviewed.map((v) => `${v.file}:${v.ref}`)) : null;
  const row = valueRow(review, readById, rowsById, record, now, promised, unitOf);
  const offered = values.filter((v) => isOfferedRef(v.ref));
  const unsure = offered.filter((v) => v.group === 'unsure');
  const sure = offered.filter((v) => v.group === 'sure');
  const failed = files.filter((f): f is UploadFile & { status: Extract<FileStatus, { s: 'failed' }> } => f.status.s === 'failed');
  const groups = notSavedGroups(values);
  const sections: UploadSection[] = [
    ...review.labFiles.flatMap((f): UploadSection[] => {
      // A report that prints no full day asks for one; once picked, it shows the pick to be changed.
      const read = readById.get(f.fileId);
      const chosen = read && !validDay(read.status.extraction.reportDate ?? undefined, { now }) ? validDay(read.status.choices.testDay ?? undefined, { now })?.slice(0, 10) ?? null : null;
      return f.needsTestDay || chosen ? [{ kind: 'undated', key: dayKey(f.fileId, 'test'), fileId: f.fileId, title: UPLOAD_TEXT.undatedTitle, label: UPLOAD_TEXT.dayOfTest, name: f.name, choose: UPLOAD_TEXT.chooseDay, chosen }] : [];
    }),
    // Asked while a ticked value waits for it, and while a cleared one does, so the cleared one can be found again (US-13 AC25).
    ...review.labFiles.filter((f, i) => f.needsPreviousDay || values.some((v) => v.file === i && v.group === 'waiting' && undatedValue(readById.get(f.fileId), v.ref))).map((f): UploadSection => ({ kind: 'undatedPrevious', key: dayKey(f.fileId, 'previous'), fileId: f.fileId, name: f.name, month: f.previousMonth, before: f.day?.slice(0, 10) ?? null })),
    ...(unsure.length ? [{ kind: 'unsure' as const, title: IMPORT_REVIEW_TEXT.checkTitle(unsure.length), footer: IMPORT_REVIEW_TEXT.checkFooter, rows: unsure.map(row) }] : []),
    ...(failed.length ? [{
      kind: 'failed' as const, title: UPLOAD_TEXT.failedTitle(failed.length),
      rows: failed.map((f) => ({ fileId: f.id, name: uploadFileName(f), line: failLine(f.status, s.platform, s.reader) })),
      retry: s.phase === 'open' && failed.some((f) => RETRYABLE[f.status.reason]) ? UPLOAD_TEXT.retryAll : null,
    }] : []),
    ...(groups.total ? [{
      kind: 'notSaved' as const, title: IMPORT_REVIEW_TEXT.notSavedTitle(groups.total),
      lines: [...groups.lines.map((l) => l.text), ...(groups.other ? [groups.other] : [])], footer: IMPORT_REVIEW_TEXT.notSavedFooter,
    }] : []),
  ];
  const waiting = inFlight(s);
  const beside = FILE_REASON_DRAWN[s.platform][s.phase === 'done' ? 'done' : 'review'].includes('notices');
  // Held already, equal: one copy of an equal reading of this upload is counted nowhere (one saves), as the web counts.
  const alreadySaved = offered.filter((v) => v.group === 'saved' && !('duplicate' in v && v.duplicate)).length;
  return {
    progress: progress(s, files),
    summary: summary(files, plan, review.labFiles.length),
    sections,
    sure: sure.length ? { line: IMPORT_REVIEW_TEXT.willSave(sure.filter((v) => v.writes).length), showAll: IMPORT_REVIEW_TEXT.showAll(sure.length), rows: sure.map(row), hide: IMPORT_REVIEW_TEXT.hide } : null,
    documents: plan.documents.length ? {
      line: UPLOAD_TEXT.documentsLine(plan.documents.length),
      rows: plan.documents.map(({ fileId, fields }) => {
        const kindKey = documentKind(fields.documentType);
        return {
          fileId, title: fields.title, kind: KIND_WORDS[kindKey][0],
          date: documentDateLine(fields.documentDate), dateKnown: fields.documentDate !== null,
          kindKey, day: fields.documentDate?.slice(0, 10) ?? null,
        };
      }),
      kinds: DOCUMENT_TYPES.map((key) => ({ key, word: KIND_WORDS[key][0] })),
      setDate: UPLOAD_TEXT.setDate, removeDate: UPLOAD_TEXT.removeDate,
    } : null,
    files: { row: UPLOAD_TEXT.filesRow(filesCounted(files)), rows: files.map((f) => {
      const reason = fileReason(f, s);
      // A hard reason owns the row; a soft one too, unless the screen draws it beside the row.
      const status = reason !== null && !(beside && f.status.s === 'read') ? reason : statusWords(f.status, s);
      return { fileId: f.id, name: uploadFileName(f), status, notFullyRead: reason !== null };
    }) },
    notices: beside ? files.flatMap((f) => softReasons(f).map((line) => ({ fileId: f.id, name: uploadFileName(f), line }))) : [],
    save: save(s, plan, review),
    stop: s.phase === 'open' && waiting ? { label: UPLOAD_TEXT.stop } : null,
    // A Save that kept originals and wrote nothing else heads with the kept line alone, never "Saved 0 values." (US-14 AC13).
    done: s.phase === 'done' ? {
      ...(s.outcome.archived && !s.outcome.values && !s.outcome.documents
        ? { line: UPLOAD_TEXT.archivedLine(s.outcome.archived), archived: null }
        : { line: UPLOAD_TEXT.savedLine(s.outcome.values, s.outcome.documents), archived: s.outcome.archived ? UPLOAD_TEXT.archivedLine(s.outcome.archived) : null }),
      // A Save that wrote no value and no shown document saved no details, so it never says it did (US-14 AC12, Brad 2026-11-23).
      unstored: s.outcome.unstored ? (s.outcome.values || s.outcome.documents ? UPLOAD_TEXT.unstoredLine : UPLOAD_TEXT.unstoredAlone) : null,
      skipped: [
        ...(s.outcome.skippedValues ? [UPLOAD_TEXT.skippedLine(s.outcome.skippedValues, false)] : []),
        ...(s.outcome.skippedLabValues ? [UPLOAD_TEXT.skippedLine(s.outcome.skippedLabValues, true)] : []),
      ],
      notSaved: refusedLines(s.outcome.refused ?? []),
    } : null,
    alreadySaved: alreadySaved ? IMPORT_REVIEW_TEXT.alreadySaved(alreadySaved) : null,
    reviewed: reviewedWrites(review),
    phase: s.phase,
    refused: s.phase === 'failed' && s.refused ? REFUSED_TEXT[s.refused] : null,
    closeEnabled: s.phase !== 'saving',
    editable: s.phase === 'open' || s.phase === 'saveFailed',
    doneLabel: UPLOAD_TEXT.done,
  };
}
