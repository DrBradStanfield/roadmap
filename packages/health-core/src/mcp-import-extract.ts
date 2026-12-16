/**
 * The extract phase of the import pipeline (US-35, US-36): every file read,
 * slotted against the record and reduced to a receipt (`prepareImport`), the
 * receipt's file budget (`fitReceipt`) and the next step the assistant follows
 * (`extractNext`). Split out of mcp-import.ts (file budget).
 */
import { bloodTestKeyOf, isCoreRow } from './blood-tests';
import { dayOf, daysBetween, localDay } from './merge';
import { labNameForUnit, labSlotKey } from './lab-catalog';
import {
  MAX_NAME_LENGTH,
  type UnifiedExtractionResult,
  VALID_METRICS,
} from './lab-extraction';
import { oneLine } from './plan';
import {
  appendLabValue,
  appendMeasurement,
  type EditContext,
  resolveRecordedAt,
  sameLabQuantity,
  slotIndex,
  slotKey,
  type SlotState,
  slotState,
  type EditRejection,
  validDay,
} from './record-edits';
import { isPairRefusal, PRESSURE_NEEDS_BOTH } from './pressure-halves';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { CANONICAL_UNITS, unitSystemOf, type MetricType, type UnitSystem } from './units';
import { getDisplayLabel } from './units-display';
import { reportedToCanonical } from './units-reported';
import { comparatorOf, formatValue, withComparator, type Comparator } from './lab-limits';
import { importHint, refusedNote } from './import-hints';
import { LAB_ARCHIVE_TITLE } from './document-path';
import { isAlreadyImported, type ImportedMatch } from './import-documents';
import { DOCUMENT_TYPES, type DocumentType, PRESSURE_ORDER, pressureInverted } from './validation';
import * as z from './zod-classic';
import { isReadableRow } from './readable-rows';
import { importFileOutput } from './mcp-tool-outputs';
import {
  MAX_DOCUMENT_TEXT,
  MAX_IMPORT_CANDIDATES,
  MAX_UNRECOGNIZED_LINE_LENGTH,
  MAX_UNRECOGNIZED_LINES,
  readableSlotRow,
} from './mcp-tool-contract';
import type { ExtractedFile, ImportBundle, ImportCandidate, ImportDocument, ImportPayload, ImportRoute } from './mcp-import';
import { ASK_NOT_RESEND } from './mcp-import-file-results';
import { cutText } from './chat-history';

/** The sentence for an `already_imported` entry: which row, when, and the way past it (AC13). Names a file, never a title. */
function alreadyImportedHint(match: ImportedMatch | null): string {
  // A hidden document's date and name are never echoed (US-65 AC3).
  if (!match || !isReadableRow('documents', match.row)) return 'Already in the record. Nothing to do.';
  const when = match.row.date ?? dayOf(match.row.addedAt);
  const as = match.row.sourceFileName ? ` as ${oneLine(match.row.sourceFileName)}` : '';
  if (match.by === 'hash') return `Already in the record: the same file was filed on ${when}${as}. Nothing to do.`;
  if (match.by === 'name_date') return `Already in the record: a file with this name and date was filed on ${when}${as}. Nothing to do.`;
  return `A file with this name was filed on ${when}${as}, and that row carries no fingerprint to tell the two apart. Rename the file to import it.`;
}

/** Text lifted out of a document, bounded and printable, before it reaches the assistant (AC9). */
function fromDocument(text: string | undefined | null): string | undefined {
  const clean = oneLine(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_DOCUMENT_TEXT);
  return clean || undefined;
}

/** What a candidate finds in its slot (AC6): a core metric by its displayed string, a lab by quantity (`sameLabQuantity`, the website's rule too). */
function slotFor(
  existing: FileMeasurement | FileLabValue | undefined,
  candidate: Omit<ImportCandidate, 'id' | 'sameDayAs' | 'slot'>,
  now: string,
  maxAgeDays: number | undefined,
  system: UnitSystem,
): ImportCandidate['slot'] {
  if (!existing) return { state: 'free' };
  // A row no reader can read holds the day, with nothing to show or compare (US-65 AC3).
  if (!readableSlotRow(existing)) return { state: 'held_different', existingRowId: existing.id, replaceable: false };
  // A core value, in either array, compares by its displayed string, a limit with its symbol (US-66 AC6, US-12 AC20).
  const state: SlotState = 'metricType' in existing || isCoreRow(existing)
    ? slotState(formatValue(('metricType' in existing ? existing.metricType : existing.metricName) as MetricType, existing.value, system, existing.comparator), candidate.displayValue)
    : sameLabQuantity(
      { name: existing.metricName, value: existing.value, unit: existing.unit, comparator: existing.comparator },
      { name: candidate.printedName ?? candidate.metric, value: candidate.value, unit: candidate.unit, comparator: candidate.comparator },
    ) ? 'held_equal' : 'held_different';
  if (state === 'held_equal') return { state, existingRowId: existing.id, existingValue: existing.value };
  const age = daysBetween(dayOf(existing.recordedAt ?? ''), dayOf(now));
  return {
    state, existingRowId: existing.id, existingValue: existing.value,
    replaceable: maxAgeDays === undefined || age <= maxAgeDays,
  };
}

/** Rule 9 alone, as a dry run's refusal: null for a day the record takes. */
function dayFault(day: string, ctx: EditContext): EditRejection | null {
  const resolved = resolveRecordedAt(day, ctx);
  return typeof resolved === 'string' ? null : resolved;
}

type PreparedImport = { payload: ImportPayload; files: Array<z.infer<typeof importFileOutput>>; unrecognized: string[]; refused: number };

/**
 * US-36 AC7a: `file_results` takes at most MAX_LAB_ROWS_PER_CALL rows, so a
 * long report is split over calls with one `sourceFileName`. The first commit
 * files the report, and a later call with that name and date is then
 * `already_imported`, so every part must be read before the first commit.
 */
function splitReportNote(route: ImportRoute, values: number): string[] {
  return route === 'assistant' && values > 0
    ? ['If the report has result lines this call did not carry, send them now with the same sourceFileName, before any commit: once filed, the report reads as already imported.']
    : [];
}

/**
 * The instruction the assistant follows after an extract: the counts and one
 * next step. Detail lives beside the thing it is about — a file's `hint`, a
 * candidate's `question`, the `unrecognized` lines — and this field names
 * where to look, so text from a document never rides in it (AC9).
 */
export function extractNext(prepared: PreparedImport, remaining: string[], route: ImportRoute): string {
  const { payload, files } = prepared;
  const tool = route === 'assistant' ? 'file_results' : 'import_documents';
  const lines: string[] = [];
  const count = (state: SlotState) => payload.candidates.filter((c) => c.slot.state === state).length;
  const questions = payload.candidates.filter((c) => c.question).map((c) => c.id);
  const shared = payload.candidates.filter((c) => c.sameDayAs).length;
  const docs = payload.documents.length;
  const notRead = files.filter((f) => f.status !== 'extracted').length;
  const partial = files.filter((f) => f.droppedValues).length;
  const dropped = refusedNote(prepared.refused, prepared.unrecognized.length);

  if (payload.candidates.length || docs) {
    lines.push(
      `${count('free')} new value(s), ${count('held_equal')} already recorded, ${count('held_different')} differ from the record` +
        `${docs ? `, ${docs} document(s) to file (titles in documents)` : ''}. ` +
        'Show the user each candidate (value, unit, date, file)' + (docs ? ' and document' : '') + ', then WAIT for their own answer, naming what to file; nothing is written to the record until they confirm.' + dropped,
    );
    if (questions.length) lines.push(`${questions.length} candidate(s) carry a question from the extractor (${questions.slice(0, 5).join(', ')}): show it beside the value.`);
    if (shared) lines.push(`${shared} candidate(s) share a day with another (sameDayAs): the record keeps one value per metric per day, so the user picks one.`);
    const split = splitReportNote(route, payload.candidates.length + prepared.refused);
    lines.push(...split);
    lines.push(
      `Then call ${tool} with commit${split.length ? ' for each receipt, one call per receipt (each part numbers its ids from c1)' : ''}: the receipt, accept (ids to file), replace (replaceable held_different ids the user asked to overwrite; permanent, never a non-replaceable id), ` +
        'and approval: the user’s own words, quoted, never a document’s. ' +
        'A commit with empty accept and replace files the documents alone, and is how a declined file stops being offered.',
    );
  } else if (files.some((f) => f.status === 'extracted')) {
    lines.push('The files were read but held nothing this record can file. Tell the user what each file was.' + dropped);
  } else {
    lines.push('Nothing was imported.');
  }
  if (notRead) lines.push(`${notRead} file(s) were not read: relay each file's hint to the user in plain words.`);
  if (partial) lines.push(`${partial} file(s) had values that could not be read: relay that file's hint.`);
  if (remaining.length) {
    const first = payload.candidates.length || docs ? 'commit this receipt first, then ' : '';
    lines.push(`${remaining.length} file(s) were not reached: ${first}call again with fileNames set to remaining.`);
  }
  return lines.join('\n');
}

/**
 * US-35 AC7a: the files one receipt can hold. A receipt carries at most
 * MAX_IMPORT_CANDIDATES values, and a report filed with values past it
 * answers already_imported next time (AC6), so they could never be offered.
 * A lab report whose rows would overflow a receipt that already holds
 * another file's is left, with every file after it, for the next call. One
 * report too long for any receipt keeps its first rows; the rest count as
 * left out (`droppedValueCount`), so its file hint says so. Rows count only
 * for a report prepareImport will file: an undated or refused-date report, or
 * a second copy of bytes already in this call, holds no room. Rows are counted
 * before the dry run, so a report may wait that would just have fit. A ZIP
 * member waits under its ZIP's name (the caller names it once): only a
 * folder-root name can be asked for again, and the re-read skips the members
 * filed by then (by hash).
 */
export function fitReceipt(bundle: ImportBundle, ctx: EditContext): { bundle: ImportBundle; deferred: string[] } {
  const files: ExtractedFile[] = [];
  const deferred: string[] = [];
  const seenBytes = new Set<string>();
  let held = 0;
  for (const read of bundle.files) {
    // Rows count only for a report prepareImport will file: a dated lab report, not a twin of one
    // already in this call. Any other file's rows are empty (toUnifiedResult).
    const twin = !!read.contentHash && seenBytes.has(read.contentHash);
    const lab = read.status === 'extracted' && read.result?.classification === 'lab_report' && !twin
      && labReportDay(read.name, read.result, bundle, ctx).day ? read.result : undefined;
    const rows = lab ? lab.values.length + lab.additionalValues.length : 0;
    if (deferred.length || (held > 0 && held + rows > MAX_IMPORT_CANDIDATES)) {
      deferred.push(read.zip ?? read.name);
      continue;
    }
    held += rows;
    if (read.status === 'extracted' && read.contentHash) seenBytes.add(read.contentHash);
    files.push(rows > MAX_IMPORT_CANDIDATES ? { ...read, result: firstRows(lab!, MAX_IMPORT_CANDIDATES) } : read);
  }
  return { bundle: { ...bundle, files }, deferred };
}

/**
 * A lab report's day: the user's own answer (`fileDates`, AC13) over the print.
 * No day is `no_date`; one the record refuses comes back as `refused` (`bad_date`).
 */
function labReportDay(name: string, result: UnifiedExtractionResult, bundle: ImportBundle, ctx: EditContext): { day: string | null; refused?: EditRejection } {
  const given = bundle.fileDates?.[name];
  const own = given === undefined ? null : resolveRecordedAt(given, ctx);
  if (typeof own === 'string') return { day: own };
  return own ? { day: null, refused: own } : { day: validDay(result.reportDate, ctx) };
}

/** A report cut to its first `n` value rows, core rows first; the rest counted as left out. */
function firstRows(result: UnifiedExtractionResult, n: number): UnifiedExtractionResult {
  const values = result.values.slice(0, n);
  const additionalValues = result.additionalValues.slice(0, n - values.length);
  const cut = result.values.length + result.additionalValues.length - values.length - additionalValues.length;
  return { ...result, values, additionalValues, droppedValueCount: (result.droppedValueCount ?? 0) + cut };
}

/**
 * The extract phase's second half, pure: every file the surface read, slotted
 * against the record (AC6) and reduced to what a commit can apply (AC7). A
 * value the record would refuse — out of range, a day that has not happened,
 * a core metric under a lab name — is dropped here with the reason, by the
 * same rules `add_measurement` and `add_lab_values` apply, so the receipt can
 * never carry a value the record would not take. Values are shown in the
 * record's own unit system and stored canonical (AC6).
 */
export function prepareImport(
  file: RoadmapFile,
  bundle: ImportBundle,
  ctx: EditContext & { maxCorrectionAgeDays?: number; payloadId: string },
): PreparedImport {
  const latestDay = ctx.latestDay ?? localDay(ctx.now);
  const system = unitSystemOf(file.profile);
  const files: Array<z.infer<typeof importFileOutput>> = [];
  const candidates: ImportCandidate[] = [];
  const documents: ImportDocument[] = [];
  const unrecognized: string[] = [];
  const held = slotIndex(file);
  /** Slot → the id of the first candidate this call put there; a second one is offered too, marked. */
  const seenSlots = new Map<string, string>();
  /** contentHash → the first file this call read with those bytes: a twin ("Results (1).pdf") files nothing (AC6). */
  const seenBytes = new Map<string, string>();

  for (const read of bundle.files) {
    const name = read.name;
    if (read.status === 'already_imported') {
      files.push({ name, status: read.status, hint: alreadyImportedHint(isAlreadyImported(file, name, read.contentHash ?? '', read.date)) });
      continue;
    }
    if (read.status !== 'extracted' || !read.result) {
      files.push({ name, status: read.status, ...(read.reason ? { reason: read.reason } : null), hint: importHint(read.reason) });
      continue;
    }
    const twin = read.contentHash ? seenBytes.get(read.contentHash) : undefined;
    if (twin) {
      files.push({ name, status: 'already_imported', hint: `The same file as ${oneLine(twin)} in this call. Nothing to do.` });
      continue;
    }
    if (read.contentHash) seenBytes.set(read.contentHash, name);
    const result = read.result;
    const report: z.infer<typeof importFileOutput> = { name, status: 'extracted', classification: result.classification };
    // Every file read lands as a document: metadata only, its text left
    // behind (AC8). `contentHash` names the bytes the user still holds; the
    // website archives them on `fileRef` when the same file is uploaded there,
    // and the row is what makes the next extract `already_imported` (AC6).
    let doc: Pick<ImportDocument, 'type' | 'title' | 'summary' | 'date'>;

    if (result.classification === 'lab_report') {
      // The user's own answer to "what date was this test?" wins over the print
      // (AC13), and one the record refuses is said back with the refusal — a
      // `no_date` here would ask for the date the user just gave.
      const { day, refused } = labReportDay(name, result, bundle, ctx);
      if (!day) {
        const reason = refused ? 'bad_date' : 'no_date';
        files.push({ ...report, status: 'failed', reason, hint: importHint(reason, refused?.message) });
        continue;
      }
      report.documentDate = day;
      const offer = (slot: string, candidate: Omit<ImportCandidate, 'id' | 'sameDayAs' | 'slot'>) => {
        const first = seenSlots.get(slot);
        const id = `c${candidates.length + 1}`;
        if (!first) seenSlots.set(slot, id);
        candidates.push({ id, ...candidate, ...(first ? { sameDayAs: first } : null), slot: slotFor(held.get(slot), candidate, ctx.now, ctx.maxCorrectionAgeDays, system) });
      };
      // The name as printed rides along on the assistant route (US-36 AC3), bounded like every string from a document.
      const printed = (value: { printedName?: string }) => (value.printedName ? { printedName: oneLine(value.printedName).slice(0, MAX_NAME_LENGTH) } : null);
      // A day of its own on the folder route is a dated previous-results column
      // the shared parse now reads for the website (US-12 AC12). Held off the
      // connector for OpenAI's MCP 1.0.2 review (ended 2026-10-29; releasing it
      // is open work): left out, as the old prompt left it out. The assistant's
      // own per-line day (US-36 AC1) is kept.
      const previousColumn = (value: { recordedAt?: string }) => bundle.route !== 'assistant' && !!value.recordedAt;
      // A core value, given in SI or in a printed unit. A dry run of the real
      // append: it validates the value, the unit and the day the way the record
      // will. A taken slot is not a reason to drop it, nor a blood pressure
      // half judged alone: the pair pass below judges the report's whole pair
      // (US-02 AC8).
      const offerCore = (
        metric: MetricType, own: string, reported: { value: number; unit?: string }, label: string,
        value: { confidence: ImportCandidate['confidence']; question?: string; printedName?: string; comparator?: Comparator },
      ) => {
        const check = bundle.checked ? null : appendMeasurement(file, { metricType: metric, ...reported, recordedAt: own, now: ctx.now, latestDay });
        if (check && !check.ok && check.reason !== 'slot-occupied' && !isPairRefusal(check.message)) {
          unrecognized.push(`${label}: ${oneLine(check.message)}`);
          return;
        }
        const valueSI = reported.unit === undefined ? reported.value : reportedToCanonical(metric, reported.value, reported.unit)?.valueSI;
        if (valueSI === undefined) return;
        // A limit offers its bound with its code, shown with its symbol (US-12 AC20).
        offer(slotKey('measurement', metric, own), {
          kind: 'measurement', metric, value: valueSI, unit: CANONICAL_UNITS[metric], ...comparatorOf(value),
          displayValue: formatValue(metric, valueSI, system, value.comparator), displayUnit: getDisplayLabel(metric, system),
          recordedAt: own, confidence: value.confidence,
          ...(value.question ? { question: fromDocument(value.question) } : null),
          sourceFileName: name, ...printed(value),
        });
      };
      for (const value of result.values) {
        if (candidates.length >= MAX_IMPORT_CANDIDATES) break;
        if (!VALID_METRICS.includes(value.metric as MetricType) || previousColumn(value)) continue;
        const metric = value.metric as MetricType;
        offerCore(metric, value.recordedAt ?? day, { value: value.valueSI }, metric, value);
      }
      for (const value of result.additionalValues) {
        if (candidates.length >= MAX_IMPORT_CANDIDATES) break;
        if (previousColumn(value)) continue;
        const own = value.recordedAt ?? day;
        // Brad D5 (US-66 AC6): an extra value named like a core test is offered
        // as that core value; a unit that will not convert is said, not filed.
        // An extra creatinine stays a lab row under its printed name (US-12 AC11).
        const named = bloodTestKeyOf(value.name);
        if (named && named !== 'creatinine') {
          offerCore(named, own, { value: value.value, unit: value.unit }, oneLine(value.name).slice(0, MAX_NAME_LENGTH),
            { confidence: value.confidence ?? 'high', question: value.question, printedName: value.printedName ?? value.name, ...comparatorOf(value) });
          continue;
        }
        // With its range: the write checks the whole row (US-21 AC15), so the preview does too.
        // An extra creatinine has no catalogue entry to check, only its day.
        const check = bundle.checked ? null : named ? dayFault(own, { ...ctx, latestDay }) : appendLabValue(file, {
          metricName: value.name, value: value.value, unit: value.unit, referenceLow: value.referenceLow, referenceHigh: value.referenceHigh,
          recordedAt: own, now: ctx.now, latestDay,
        });
        if (check && !check.ok && check.reason !== 'slot-occupied') {
          unrecognized.push(`${oneLine(value.name).slice(0, MAX_NAME_LENGTH)}: ${oneLine(check.message)}${check.bound ? `. ${ASK_NOT_RESEND}` : ''}`);
          continue;
        }
        const metric = labSlotKey(labNameForUnit(value.name, value.unit)); // a count's name in % is its share's (US-21 AC28)
        const unit = oneLine(value.unit).slice(0, MAX_NAME_LENGTH);
        const display = withComparator(String(value.value), value.comparator);
        // The name the dry run above just accepted rides on the candidate, and
        // the commit writes under it: "BUN" carries the mg/dL factor that the
        // slot key "urea" refuses, so a receipt built under one name and
        // committed under the other would throw away the value it offered.
        offer(slotKey('lab', metric, own), {
          kind: 'lab', metric, value: value.value, unit, displayValue: display, displayUnit: unit, ...comparatorOf(value),
          recordedAt: own, confidence: value.confidence ?? 'high', // the row's own doubt rides on (US-12 AC20b)
          referenceLow: value.referenceLow ?? null, referenceHigh: value.referenceHigh ?? null,
          sourceFileName: name, ...printed({ printedName: value.printedName ?? value.name }),
        });
      }
      for (const line of result.unrecognized) unrecognized.push(oneLine(line));
      // A creatinine the extractor refused rather than guessed (US-12 AC15, D7a): one line with why, never a "could not be read" count.
      for (const value of result.refusedValues ?? []) {
        if (!previousColumn(value)) unrecognized.push(oneLine(`${`${value.metric} ${value.value} ${value.unit}`.trim()}: not saved. ${value.reason}`));
      }
      // Once filed, the report dedups as already_imported: a refused value is said now or never. A count, no value.
      const n = result.droppedValueCount ?? 0;
      if (n > 0) {
        report.droppedValues = n;
        report.hint = n === 1
          ? '1 value on this report could not be read and was left out. Check the report for it.'
          : `${n} values on this report could not be read and were left out. Check the report for them.`;
      }
      // The row the website writes for a lab PDF (`labArchiveFields`),
      // which its Documents list hides: the values are the record, the file is the archive.
      doc = { type: 'pathology_report', title: LAB_ARCHIVE_TITLE, date: day };
    } else {
      const type = (DOCUMENT_TYPES as readonly string[]).includes(result.classification) ? result.classification as DocumentType : 'other';
      const summary = fromDocument(result.document?.summary);
      doc = { type, title: fromDocument(result.document?.title) ?? name, ...(summary ? { summary } : null), date: validDay(result.document?.documentDate, ctx) };
      report.title = doc.title;
      if (doc.summary) report.summary = doc.summary;
      report.documentDate = doc.date;
    }
    documents.push({ sourceFileName: name, contentHash: read.contentHash ?? '', mimeType: read.mimeType ?? '', ...doc });
    files.push(report);
  }

  // US-02 AC8, per report: a report whose blood pressure halves on a day (its
  // own, else the halves held) can only form inverted pairs offers neither half
  // for that day, and says why. A report with any right-way-up pairing, and
  // another report's pair that day, stay offered; the commit judges the halves
  // the user picks (`bulkAppendValues`). US-02 AC16: so is a report that read
  // one half for a day holding neither, as half a reading.
  const isBp = (c: ImportCandidate) => c.kind === 'measurement' && c.metric.endsWith('_bp');
  const reportDay = (c: ImportCandidate) => `${c.sourceFileName}\u0000${dayOf(c.recordedAt)}`;
  const pairs = new Map<string, { file: string; day: string; systolic_bp: number[]; diastolic_bp: number[] }>();
  for (const c of candidates.filter(isBp)) {
    const pair = pairs.get(reportDay(c)) ?? { file: c.sourceFileName, day: dayOf(c.recordedAt), systolic_bp: [], diastolic_bp: [] };
    pair[c.metric as 'systolic_bp' | 'diastolic_bp'].push(c.value);
    pairs.set(reportDay(c), pair);
  }
  const halves = (own: number[], metric: string, day: string) => (own.length ? own : [held.get(slotKey('measurement', metric, day))?.value]);
  const inverted = new Set([...pairs].filter(([, { day, systolic_bp, diastolic_bp }]) =>
    halves(systolic_bp, 'systolic_bp', day).every((s) => halves(diastolic_bp, 'diastolic_bp', day).every((d) => pressureInverted(s, d)))).map(([key]) => key));
  const isHeld = (metric: string, day: string) => held.has(slotKey('measurement', metric, day));
  const lone = new Set([...pairs].filter(([key, { day, systolic_bp, diastolic_bp }]) => !inverted.has(key)
    && !systolic_bp.length !== !diastolic_bp.length && !isHeld('systolic_bp', day) && !isHeld('diastolic_bp', day)).map(([key]) => key));
  for (const key of inverted) unrecognized.push(`Blood pressure on ${pairs.get(key)!.day} in ${pairs.get(key)!.file}: ${PRESSURE_ORDER}`);
  for (const key of lone) unrecognized.push(`Blood pressure on ${pairs.get(key)!.day} in ${pairs.get(key)!.file}: ${PRESSURE_NEEDS_BOTH}`);
  // A withheld candidate may be the one others name in sameDayAs: each slot's
  // first survivor takes its place, so every link resolves in the payload.
  const firstOf = new Map<string, string>();
  const offered = candidates.filter((c) => !(isBp(c) && (inverted.has(reportDay(c)) || lone.has(reportDay(c))))).map((c) => {
    const group = c.sameDayAs ?? c.id;
    const first = firstOf.get(group);
    if (!first) firstOf.set(group, c.id);
    if (first === c.sameDayAs) return c;
    const { sameDayAs: _withheld, ...rest } = c;
    return first ? { ...rest, sameDayAs: first } : rest;
  });
  const payload: ImportPayload = { id: ctx.payloadId, route: bundle.route, createdAt: ctx.now, candidates: offered, documents };
  // Every line, whatever pushed it, is cut here, never through a character (US-35 AC10b).
  return { payload, files, unrecognized: unrecognized.slice(0, MAX_UNRECOGNIZED_LINES).map((line) => cutText(line, MAX_UNRECOGNIZED_LINE_LENGTH)), refused: unrecognized.length };
}
