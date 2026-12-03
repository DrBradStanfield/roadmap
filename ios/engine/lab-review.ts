// The iPhone app's lab upload review (US-52 AC8): what the server proposed,
// shown for the user to tick, and the ticked values turned into health-core's
// bulk rows. The write itself is `bulkAppendValues`, the website's and the
// connector's one bulk rule (my-data.ts `labImport`). No clinical rule here.
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { validDay, type BulkRow } from '../../packages/health-core/src/record-edits';
import { METRIC_LABELS } from '../../packages/health-core/src/mappings';
import { documentView, pendingRowsFor } from '../../packages/health-core/src/document-save';
import { unreadLines, type AdditionalLabValue, type DocumentResult, type ExtractedValue, type RefusedLabValue, type UnreadLabValue } from '../../packages/health-core/src/lab-extraction';
import { labTestLabel } from '../../packages/health-core/src/lab-catalog';
import { labPlausibleNote, labUnitRefusalLine, labValueLabel } from '../../packages/health-core/src/lab-series';
import { isReadableRow } from '../../packages/health-core/src/readable-rows';
import { withComparator } from '../../packages/health-core/src/lab-limits';
import { classifyReport } from './lab-review-groups';
import type { RefusalReason } from './contract';
import { notSavedGroups, type ClassifiedValue, type ImportRefusal } from '../../packages/health-core/src/import-review';

/** The server's answer (`data` of POST /api/app/v1/lab-import). */
export interface Extraction {
  classification: string;
  reportDate: string | null;
  values?: ExtractedValue[];
  additionalValues?: AdditionalLabValue[];
  refusedValues?: RefusedLabValue[];
  droppedValueCount?: number;
  /** The dropped rows that name their test, with why (US-12 AC19). */
  unreadValues?: UnreadLabValue[];
  /** A letter, discharge summary or other document: what the web files (US-52 AC13d). */
  document?: DocumentResult | null;
}

/** A non-lab document as the review card shows it: the web's old ReviewTable card (US-52 AC13d). */
export interface DocumentReview {
  /** The model's classification, shown read-only ("clinic letter"). */
  classification: string;
  title: string;
  /** A past day, else null ("Date unknown"): a month alone keeps no day, as on the web. */
  documentDate: string | null;
  /** The first 300 characters of the text, with "..." when there is more. */
  preview: string;
  /** The record already holds a document from a file of this name: the keep tick starts off. */
  alreadySaved: boolean;
  /** A metadata-only row holds these bytes (a failed save, or the connector's;
   *  US-14 AC4): the card starts from its title and date, and the original is
   *  filed behind it even when the keep tick is off, as the web archives it. */
  held: boolean;
}

export interface LabReviewItem {
  /** `v<i>` for a core value, `a<i>` for an additional one: what the save names. */
  ref: string;
  label: string;
  /** As the report printed it, in its own unit; a limit with its symbol, "> 60" (US-12 AC20). */
  value: string;
  unit: string;
  /** The value's own day; null means the report's day. */
  day: string | null;
  /** The extractor was unsure, or guessed the unit (US-12 AC16): the review says so. */
  check: boolean;
  /** The extractor's own question, such as "Was this a blood test?" (resolveLabValues).
   *  The review shows it and leaves the value unticked. */
  question?: string;
}

export interface LabReview {
  isLabReport: boolean;
  /** The report's day when it printed a full one; null asks the user to pick. */
  reportDay: string | null;
  items: LabReviewItem[];
  /** Rows the server would not convert (US-12 AC15) and the rows it could not
   *  read that name their test (AC19): "Not saved", each label on one line only. */
  notSaved: Array<{ label: string; reason: string }>;
  /** Rows the extractor could not read that name no test (US-12 AC8). */
  unreadCount: number;
  /** The document to file, when the file is not a lab report. */
  document: DocumentReview | null;
}

const ownDay = (recordedAt: string | undefined, now: string) => validDay(recordedAt, { now });

/** The web's document dedup: a live row from a file of the same name (stable across re-reads, where titles drift). */
function alreadySaved(file: RoadmapFile | null, sourceFileName: string | null): boolean {
  return !!file && !!sourceFileName && file.documents.some((d) => !d.deleted && d.sourceFileName === sourceFileName);
}

function documentReview(document: DocumentResult, now: string, file: RoadmapFile | null, sourceFileName: string | null, contentHash: string | null): DocumentReview {
  const text = document.contentMarkdown ?? '';
  // The newest metadata-only shown-document row for these bytes, as the web's card reads it.
  // Found among every row, as the save finds it; its title and date are shown only when
  // a reader can read it (US-65), else the extraction's own.
  const live = file ? file.documents.filter((d) => !d.deleted) : [];
  const found = pendingRowsFor(live.map(documentView), contentHash, false)[0];
  const readable = found && isReadableRow('documents', live.find((d) => d.id === found.id));
  const held = readable ? found : undefined;
  return {
    classification: document.classification,
    title: held?.title ?? document.title,
    documentDate: ownDay((held ? held.documentDate : document.documentDate) ?? undefined, now),
    preview: text.length > 300 ? `${text.slice(0, 300)}...` : text,
    alreadySaved: alreadySaved(file, sourceFileName),
    held: !!found,
  };
}

export function labReview(extraction: Extraction, now: string, file: RoadmapFile | null = null, sourceFileName: string | null = null, contentHash: string | null = null): LabReview {
  const notSaved = unreadLines(extraction);
  const items: LabReviewItem[] = [
    ...(extraction.values ?? []).map((v, i) => ({
      ref: `v${i}`,
      label: METRIC_LABELS[v.metric] ?? v.printedName ?? v.metric,
      value: withComparator(String(v.displayValue), v.comparator),
      unit: v.displayUnit,
      day: ownDay(v.recordedAt, now),
      check: v.confidence !== 'high' || v.unitGuessed === true,
      ...(v.question ? { question: v.question } : {}),
    })),
    ...(extraction.additionalValues ?? []).map((v, i) => ({
      ref: `a${i}`,
      label: labTestLabel(v.name),
      value: withComparator(String(v.value), v.comparator),
      unit: v.unit,
      day: ownDay(v.recordedAt, now),
      check: false,
    })),
  ];
  return {
    isLabReport: extraction.classification === 'lab_report',
    reportDay: ownDay(extraction.reportDate ?? undefined, now),
    items,
    notSaved: notSaved.lines,
    unreadCount: notSaved.otherCount,
    document: extraction.classification !== 'lab_report' && extraction.document
      ? documentReview(extraction.document, now, file, sourceFileName, contentHash)
      : null,
  };
}

/** `rows`: what Save submits. `summary`: what that save does to each ticked value, from the
 *  same classification, so the receipt and the write never disagree. */
export type LabRowsResult = { ok: true; rows: BulkRow[]; summary: LabSaveSummary } | { ok: false; reason: RefusalReason; message: string };

/**
 * The rows Save submits for the ticked values, each on its own day or the report's:
 * the import review's own (`classifyReport`, US-13 AC13), so a value the record holds
 * or would refuse is never sent. `reportDay` is the user's choice: a real day that has happened.
 */
export function labRows(extraction: Extraction, refs: string[], reportDay: string, now: string, file: RoadmapFile): LabRowsResult {
  const fallback = validDay(reportDay, { now });
  for (const ref of refs) {
    const index = Number(ref.slice(1));
    const core = ref[0] === 'v' ? extraction.values?.[index] : undefined;
    const extra = ref[0] === 'a' ? extraction.additionalValues?.[index] : undefined;
    const value = core ?? extra;
    if (!value || !Number.isInteger(index)) return { ok: false, reason: 'not-found', message: 'That value is not in this report.' };
    // A value with a day of its own that is not a real past day (an undated
    // column the server should have stripped) is never filed on another day.
    const day = value.recordedAt !== undefined ? ownDay(value.recordedAt, now) : fallback;
    if (!day) {
      return value.recordedAt !== undefined
        ? { ok: false, reason: 'invalid-date', message: 'A value in this report has no usable date.' }
        : { ok: false, reason: 'invalid-date', message: 'Pick the day of the test: a real day, today or before.' };
    }
  }
  const { rows, values } = classifyReport(extraction, file, refs, fallback, now);
  return { ok: true, rows, summary: labSaveSummary(values) };
}

export interface LabSaveSummary {
  saved: number;
  /** The day already held a value: left as it was (the web's "Replace" is not in the app yet). */
  skipped: number;
  /** Refused by the record's rules: a lab unit the catalogue does not take, or a value out of range.
   *  `line`: the whole sentence to show as it is, the web's, for every refused lab value (US-52 AC8). */
  refused: Array<{ label: string; message: string; line?: string }>;
  /** Ticked values another reading of the same test that day displaced, one line per reason
   *  with their labels (health-core `notSavedGroups`): save all's notes name them (US-52 AC8b). */
  sameDay: string[];
}

/** One refused row in the engine's own words: for a lab value the web's upload line, shown
 *  whole (it says "not saved" itself), never the store's message, which is the copy an
 *  assistant reads (US-52 AC8, US-21 AC15, AC26); for a core value its range message. */
export function refusalWords(refusal: ImportRefusal): LabSaveSummary['refused'][number] {
  if ('measurement' in refusal) return { label: METRIC_LABELS[refusal.measurement.metricType] ?? refusal.measurement.metricType, message: refusal.measurement.message };
  const r = refusal.lab;
  const line = labUnitRefusalLine(r.key, r.unit, r.fault, r.bound);
  const implausible = r.fault === 'implausible' ? labPlausibleNote(r.key, r.bound) : undefined;
  return { label: labValueLabel(r.key), message: implausible ?? line, line };
}

/** What the save does to each ticked value, from the classification its rows came from (US-13
 *  AC13): written; left as it was (`skipped`: its slot held, in the record or by an equal value
 *  of this upload that is written); refused, in the write's own words; or not saved because
 *  another reading of that test that day took the slot (`sameDay`, the review's own line). An
 *  equal copy of a refused value is neither: its winner's refusal already names it. */
export function labSaveSummary(values: readonly ClassifiedValue[]): LabSaveSummary {
  const sent = values.filter((v) => v.sent && !v.writes);
  const lost = sent.filter((v) => v.group === 'notSaved' && v.reason === 'sameDay');
  return {
    saved: values.filter((v) => v.sent && v.writes).length,
    skipped: sent.filter((v) => !v.refusal && (v.group === 'saved' || (v.group === 'unsure' && v.reasons.includes('conflict')))).length,
    refused: sent.flatMap((v) => (v.refusal ? [refusalWords(v.refusal)] : [])),
    sameDay: notSavedGroups(lost).lines.map((l) => l.text),
  };
}
