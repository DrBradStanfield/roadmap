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
import { readStoolTest } from './stool-test';
import type { ScreeningPerson } from './upload-screening';
import { labReadFound, planIsEmpty, uploadSavePlan, type UploadSavePlan } from './upload-plan';
import { readFiles, reviewAt, reviewedWrites, type ReviewedValue, type UploadReview } from './upload-review';
import { type PhonePlatform, failLine, FILE_NOTICE_TEXT, FIX_ERRORS_TEXT, longDate, REFUSED_TEXT, REVIEW_CELL_TEXT, UNREADABLE_VALUE_TEXT, UPLOAD_TEXT } from './upload-text';
import { UNDATED_PREVIOUS, type UnifiedExtractionResult } from './lab-extraction';
import { withComparator } from './lab-limits';
import { candidates } from './upload-candidates';
import { validDay } from './record-edits';
import type { UploadPlatform } from './upload-rules';

// replaces identifies the saved row. replacing means Replace still targets it.
// An error excludes this core value without blocking other saves.
export interface ValueRow {
  fileId: string; ref: string; label: string; reasons: UnsureReason[]; conflict: string | null;
  ticked: boolean; replaces: string | null; replacing: boolean; error: string | null;
  // unitNote flags a guessed unit. day is the save date (YYYY-MM-DD), or null while pending.
  // held shows the existing reading for that day.
  value?: string; unit?: string; question?: string | null; unitNote?: string | null; day?: string | null; dayLine?: string | null;
  replace?: string | null; replaceLabel?: string | null; held?: string | null;
  // Duplicates cannot replace a reading or be saved separately.
  copy?: string | null;
  // During a save, only rows in the review snapshot qualify when one is present.
  saves: boolean;
  shown?: ShownValue;
}
// Key each control by its date source. Changing the chosen day must leave the key stable.
export const dayKey = (fileId: string, source: 'test' | 'previous' | `printed:${string}`) => `${fileId}|${source}`;
export type UploadSection =
  // Assume no date. Keep the chosen day (YYYY-MM-DD) editable.
  | { kind: 'undated'; key: string; fileId: string; title: string; label: string; name: string; choose?: string; chosen?: string | null }
  // Respect month (YYYY-MM) and choose a day earlier than `before` when provided.
  | { kind: 'undatedPrevious'; key: string; fileId: string; name: string; month: string | null; before: string | null }
  | { kind: 'unsure'; title: string; footer: string; rows: ValueRow[] }
  | { kind: 'failed'; title: string; rows: Array<{ fileId: string; name: string; line: string }>; retry: string | null }
  | { kind: 'notSaved'; title: string; lines: string[]; footer: string };

export interface UploadView {
  progress: { done: number; total: number; line: string; zip: string | null } | null;
  summary: string;
  sections: UploadSection[];
  sure: { line: string; showAll: string; rows: ValueRow[]; hide?: string } | null;
  documents: {
    line: string; rows: Array<{ fileId: string; title: string; kind: string; date: string; dateKnown: boolean; kindKey?: DocumentType; day?: string | null }>;
    kinds?: Array<{ key: DocumentType; word: string }>; setDate?: string; removeDate?: string;
  } | null;
  files: { row: string; rows: Array<{ fileId: string; name: string; status: string; notFullyRead: boolean }> };
  // Show each refusal, failure, stop, truncation or empty read once per screen.
  // iPhone review repeats failures in the collapsed Files list.
  notices: Array<{ fileId: string; name: string; line: string }>;
  // why gives the first blocker or another reason Save must wait.
  save: { label: string; enabled: boolean; why: string | null; error: string | null; blockers: Blocker[] };
  stop: { label: string } | null;
  // skipped means another writer took the slot. notSaved lists final refusals.
  done: { line: string; archived: string | null; unstored: string | null; skipped: string[]; notSaved: string[] } | null;
  // Text count of equal readings already in the record that day, excluding upload duplicates.
  alreadySaved?: string | null;
  // Pass reviewed unchanged to saveStarted. Save must write only what the user reviewed.
  reviewed?: ReviewedValue[];
  // refused applies to the entire upload. Never close the review during a save.
  phase?: UploadState['phase'];
  refused?: string | null;
  closeEnabled?: boolean;
  doneLabel?: string;
  // Never change review choices during a save.
  editable?: boolean;
}

// at identifies a row (fileId:ref) or a day control (dayKey).
export interface Blocker { why: string; at: string }

const READING: readonly FileStatus['s'][] = ['converting', 'sending'];
const AT_REST: readonly FileStatus['s'][] = ['known', 'refused', 'read', 'failed', 'stopped'];

// Keep these channels in sync with each screen. The iPhone layout is unchecked here.
export const FILE_REASON_DRAWN: Record<UploadPlatform, Record<'review' | 'done', ReadonlyArray<'files' | 'notices' | 'failed'>>> = {
  web: { review: ['files'], done: ['files'] },
  phone: { review: ['failed', 'notices', 'files'], done: ['files'] },
};

// Never claim a partial read for a file that was never read.
function softReasons(f: UploadFile, screened = false): string[] {
  if (f.status.s !== 'read') return [];
  const partial = f.pages?.pageCut ? UPLOAD_TEXT.tooManyPages : FILE_NOTICE_TEXT.truncated;
  return [f.pages?.truncated ? partial : null, screened ? null : emptyRead(f)].filter((l): l is string => l !== null);
}

export function fileReason(f: UploadFile, s: UploadState, screened = false, phone: PhonePlatform = 'ios'): string | null {
  const status = f.status;
  switch (status.s) {
    case 'refused': case 'failed': case 'stopped': return statusWords(status, s, phone);
    case 'read': return softReasons(f, screened).join(' ') || null;
    case 'known': case 'unlisted': case 'listing': case 'waiting': case 'hashing': case 'hashed': case 'converting': case 'ready': case 'sending': return null;
    default: {
      const unknown: never = status;
      throw new Error(`fileReason: no rule for status ${(unknown as FileStatus).s}`);
    }
  }
}

function statusWords(status: FileStatus, s: UploadState, phone: PhonePlatform): string {
  switch (status.s) {
    case 'known': return UPLOAD_TEXT.statusKnown;
    case 'refused': return UPLOAD_TEXT.statusRefused(status.verdict, status.more);
    case 'read': return UPLOAD_TEXT.statusRead;
    case 'failed': return failLine(status, s.platform, s.reader, phone);
    case 'stopped': return UPLOAD_TEXT.stoppedLine;
    default: return READING.includes(status.s) ? UPLOAD_TEXT.statusReading : UPLOAD_TEXT.statusWaiting;
  }
}

const undatedValue = (f: ReturnType<typeof readFiles>[number] | undefined, ref: string) => !!f && valueAt(f.status.extraction, ref)?.value.recordedAt === UNDATED_PREVIOUS;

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

function printedFacts(x: UnifiedExtractionResult | undefined, ref: string, day: string | null | undefined, reportDay: string | null, now: string, edit: number | undefined) {
  const at = x && valueAt(x, ref);
  if (!at) return {};
  const own = at.value;
  const coreValue = at.kind === 'core' ? at.value : null;
  const number = at.kind === 'core' ? at.value.displayValue : at.value.value;
  // Save edits without limit signs. Core edits use SI and other labs keep their own units.
  return {
    value: edit !== undefined ? String(edit) : withComparator(String(number), own.comparator),
    unit: edit !== undefined && coreValue ? getDisplayLabel(coreValue.metric as MetricType, 'si') : at.kind === 'core' ? at.value.displayUnit : at.value.unit,
    question: own.question ?? null,
    unitNote: coreValue?.unitGuessed ? REVIEW_CELL_TEXT.checkUnit : null,
    day: savesOn(day, reportDay, now),
  };
}

// Never save an invalid reading date. Use the report date instead.
export const savesOn = (day: string | null | undefined, reportDay: string | null, now: string): string | null =>
  day == null ? null : validDay(day, { now })?.slice(0, 10) ?? reportDay?.slice(0, 10) ?? null;

// Keep core values and vitals in grid units. Never show an unreadable value
// or a limit sign copied onto a correction.
export function heldText(row: FileMeasurement | FileLabValue | undefined, record: RoadmapFile, unitOf = (m: MetricType) => cellUnitFor(record, m)): string | null {
  if (!row) return null;
  if (!isReadableRow('metricType' in row ? 'measurements' : 'labValues', row)) return UNREADABLE_VALUE_TEXT;
  const core = heldSide(row, record, unitOf);
  if (core) return `${core.text} ${core.unit}`;
  return [withComparator(String(row.value), comparatorOf(row, record)), (row as FileLabValue).unit].filter(Boolean).join(' ');
}

const comparatorOf = (row: FileMeasurement | FileLabValue, record: RoadmapFile) => effectiveComparator<FileMeasurement | FileLabValue>('metricType' in row ? record.measurements : record.labValues, row);

export function heldSide(row: FileMeasurement | FileLabValue | undefined, record: RoadmapFile, unitOf = (m: MetricType) => cellUnitFor(record, m)): ConflictSide | null {
  if (!row || !isReadableRow('metricType' in row ? 'measurements' : 'labValues', row) || !('metricType' in row || isCoreRow(row))) return null;
  const metric = ('metricType' in row ? row.metricType : row.metricName) as MetricType;
  const comparator = comparatorOf(row, record) ?? null;
  return { text: limitCellText(metric, row.value, unitOf(metric), comparator), unit: cellLabel(metric, unitOf(metric)), value: cellFromSI(metric, row.value, unitOf(metric)), comparator };
}

// promised holds reviewed fileId:ref pairs. Null means no extra restriction.
const valueRow = (review: UploadReview, reads: Map<string, ReturnType<typeof readFiles>[number]>, rows: Map<string, FileMeasurement | FileLabValue>, record: RoadmapFile, now: string,
  promised: Set<string> | null, unitOf: ((metric: MetricType) => CellUnit) | undefined) =>
  (v: ClassifiedValue): ValueRow => {
    const lab = reviewAt(review.labFiles, v.file);
    const read = reads.get(lab.fileId);
    const edit = read?.status.choices.edits[v.ref];
    const facts = printedFacts(read?.status.extraction, v.ref, lab.days[v.ref], lab.day, now, edit);
    const heldId = review.held.get(`${v.file}:${v.ref}`);
    const dayLine = facts.day ? longDate(facts.day) ?? facts.day : null;
    const at = read ? valueAt(read.status.extraction, v.ref) : undefined;
    const row = rowOf(review, v);
    const shown = unitOf && at ? shownValue(at, edit, at.kind === 'core' ? unitOf(at.value.metric as MetricType) : 'si', read?.status.choices.editUnits?.[v.ref]) : undefined;
    // Keep conflicting readings distinguishable when rounding would make them look equal.
    const finer = finerSides(shown && at ? (read?.status.choices.typed?.[v.ref] ? null : shownSide(shown, at, edit)) : printedSide(at, edit, record), heldSide(heldId ? rows.get(heldId) : undefined, record, unitOf));
    return { ...facts, dayLine, ...row,
      ...(finer && !shown ? { value: finer.text } : {}),
      replace: heldId ? REVIEW_CELL_TEXT.replace : null,
      replaceLabel: heldId && dayLine ? REVIEW_CELL_TEXT.replaceLabel(v.label, dayLine) : null,
      held: finer?.saved ?? heldText(heldId ? rows.get(heldId) : undefined, record, unitOf),
      copy: v.copy && !(row.error && !row.reasons.includes('conflict')) ? NOT_SAVED_TEXT.sameDay : null,
      saves: v.sent && v.writes && (!promised || promised.has(`${lab.fileId}:${v.ref}`)),
      ...(shown ? { shown: finer ? { ...shown, text: finer.text, number: finer.number } : shown } : {}),
    };
  };

const rowOf = (review: UploadReview, v: ClassifiedValue, refused = refusedRow(review)(v)) => ({
  fileId: reviewAt(review.labFiles, v.file).fileId, ref: v.ref, label: v.label,
  reasons: v.group === 'unsure' ? v.reasons : [],
  // Never tell the user a refused row will replace a saved value.
  conflict: !v.copy && v.group === 'unsure' && v.reasons.includes('conflict') && !refused
    ? (replacingOf(review, v) ? UPLOAD_TEXT.replaces : IMPORT_REVIEW_TEXT.conflictKept) : null,
  ticked: reviewAt(review.labFiles, v.file).ticked.includes(v.ref),
  replaces: review.held.get(`${v.file}:${v.ref}`) ?? null,
  replacing: replacingOf(review, v),
  error: refused && v.refusal && 'measurement' in v.refusal ? v.refusal.measurement.message : null,
});

const replacingOf = (review: UploadReview, v: ClassifiedValue) => !v.copy && reviewAt(review.labFiles, v.file).replacing.includes(v.ref);

// A copy shares the winning row's conflict and refusal under Replace.
const refusedRow = (review: UploadReview) => (v: ClassifiedValue) => isCoreRef(v.ref) && v.sent && !v.writes
  && (v.group === 'unsure' ? v.reasons.includes('outOfRange') && (!v.reasons.includes('conflict') || !!v.copy || replacingOf(review, v)) : v.group === 'notSaved' && v.reason !== 'sameDay');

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

export const documentDateLine = (date: string | null): string => (date && longDate(date.slice(0, 10))) ?? UPLOAD_TEXT.noDate;

export function saveLabel(s: UploadState, plan: UploadSavePlan): string {
  if (s.phase === 'saving') return UPLOAD_TEXT.saving;
  const { values, documents, originals } = plan.counts;
  return values || documents || !originals ? UPLOAD_TEXT.saveBoth(values, documents) : UPLOAD_TEXT.saveOriginals(originals);
}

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
  if (s.phase === 'saveFailed') return { label, enabled: blocked === null, why: blocked, error: s.message, blockers };
  if (s.phase !== 'open') return { label, enabled: false, why: null, error: null, blockers };
  const waiting = inFlight(s);
  const why = waiting ? UPLOAD_TEXT.saveWait(waiting) : blocked;
  return { label, enabled: saveEnabled(s) && why === null, why, error: null, blockers };
}

// Save must wait for missing report dates without skipping reports.
// Refused values must never block a save.
export function saveBlockers(review: UploadReview, s: UploadState): Blocker[] {
  const choose = (fileId: string, source: Parameters<typeof dayKey>[1]) => ({ why: UPLOAD_TEXT.chooseDay, at: dayKey(fileId, source) });
  const values = candidates(review, s);
  const fix = (sent: boolean) => values.filter((c) => c.blocks && c.v.sent === sent).map((c) => ({ why: FIX_ERRORS_TEXT, at: `${c.fileId}:${c.ref}` }));
  const all = [
    ...fix(true),
    ...review.labFiles.flatMap((f, i) => [
      ...(f.needsTestDay ? [choose(f.fileId, 'test')] : []),
      ...(f.needsPreviousDay ? [choose(f.fileId, 'previous')] : []),
      ...(f.needsColumnDay ? values.filter((c) => c.file === i && c.ticked && f.waits.includes(c.ref) && c.v.group !== 'notSaved')
        .map((c) => choose(f.fileId, `printed:${c.at.value.recordedAt}`)) : []),
    ]),
    ...fix(false),
  ];
  return all.filter((b, i) => all.findIndex((o) => o.at === b.at) === i);
}

// The write must honor the same blockers as the review.
export const saveBlocked = (review: UploadReview, s: UploadState): string | null => saveBlockers(review, s)[0]?.why ?? null;

// Use the same review for display and saving so the counts match.
// Only store and count originals with a cloud connection.
export function uploadView(s: UploadState, record: RoadmapFile, now: string, review: UploadReview, cloudConnected: boolean, unitOf?: (metric: MetricType) => CellUnit, person?: ScreeningPerson, phone: PhonePlatform = 'ios'): UploadView {
  const plan = uploadSavePlan(s, record, now, review, cloudConnected, person);
  const files = 'files' in s ? s.files : [];
  const values = review.classification.values;
  const readById = new Map(readFiles(s).map((f) => [f.id, f]));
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
      const read = readById.get(f.fileId);
      const chosen = read && !validDay(read.status.extraction.reportDate ?? undefined, { now }) ? validDay(read.status.choices.testDay ?? undefined, { now })?.slice(0, 10) ?? null : null;
      return f.needsTestDay || chosen ? [{ kind: 'undated', key: dayKey(f.fileId, 'test'), fileId: f.fileId, title: UPLOAD_TEXT.undatedTitle, label: UPLOAD_TEXT.dayOfTest, name: f.name, choose: UPLOAD_TEXT.chooseDay, chosen }] : [];
    }),
    // Keep the date picker available so users can find unchecked readings again.
    ...review.labFiles.filter((f, i) => f.needsPreviousDay || values.some((v) => v.file === i && v.group === 'waiting' && undatedValue(readById.get(f.fileId), v.ref))).map((f): UploadSection => ({ kind: 'undatedPrevious', key: dayKey(f.fileId, 'previous'), fileId: f.fileId, name: f.name, month: f.previousMonth, before: f.day?.slice(0, 10) ?? null })),
    ...(unsure.length ? [{ kind: 'unsure' as const, title: IMPORT_REVIEW_TEXT.checkTitle(unsure.length), footer: IMPORT_REVIEW_TEXT.checkFooter, rows: unsure.map(row) }] : []),
    ...(failed.length ? [{
      kind: 'failed' as const, title: UPLOAD_TEXT.failedTitle(failed.length),
      rows: failed.map((f) => ({ fileId: f.id, name: uploadFileName(f), line: failLine(f.status, s.platform, s.reader, phone) })),
      retry: s.phase === 'open' && failed.some((f) => RETRYABLE[f.status.reason]) ? UPLOAD_TEXT.retryAll : null,
    }] : []),
    ...(groups.total ? [{
      kind: 'notSaved' as const, title: IMPORT_REVIEW_TEXT.notSavedTitle(groups.total),
      lines: [...groups.lines.map((l) => l.text), ...(groups.other ? [groups.other] : [])], footer: IMPORT_REVIEW_TEXT.notSavedFooter,
    }] : []),
  ];
  const screened = (f: UploadFile) => !!plan.fits?.some((row) => row.fileId === f.id)
    || (s.phase === 'done' && !!s.outcome.labScreenings && f.status.s === 'read' && readStoolTest(f.status.extraction.stoolTests).kind === 'clear');
  const waiting = inFlight(s);
  const savedValues = s.phase === 'done' ? s.outcome.values + (s.outcome.labScreenings ?? 0) : 0;
  const beside = FILE_REASON_DRAWN[s.platform][s.phase === 'done' ? 'done' : 'review'].includes('notices');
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
      const reason = fileReason(f, s, screened(f), phone);
      const status = reason !== null && !(beside && f.status.s === 'read') ? reason : statusWords(f.status, s, phone);
      return { fileId: f.id, name: uploadFileName(f), status, notFullyRead: reason !== null };
    }) },
    notices: beside ? files.flatMap((f) => softReasons(f, screened(f)).map((line) => ({ fileId: f.id, name: uploadFileName(f), line }))) : [],
    save: save(s, plan, review),
    stop: s.phase === 'open' && waiting ? { label: UPLOAD_TEXT.stop } : null,
    done: s.phase === 'done' ? {
      ...(s.outcome.archived && !savedValues && !s.outcome.documents
        ? { line: UPLOAD_TEXT.archivedLine(s.outcome.archived), archived: null }
        : { line: UPLOAD_TEXT.savedLine(savedValues, s.outcome.documents), archived: s.outcome.archived ? UPLOAD_TEXT.archivedLine(s.outcome.archived) : null }),
      unstored: !s.outcome.unstored ? null : s.outcome.unconfirmed === s.outcome.unstored
        ? (savedValues || s.outcome.documents ? UPLOAD_TEXT.unconfirmedLine : UPLOAD_TEXT.unconfirmedAlone)
        : (savedValues || s.outcome.documents ? UPLOAD_TEXT.unstoredLine : UPLOAD_TEXT.unstoredAlone),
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
