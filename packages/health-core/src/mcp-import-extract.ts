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
  type EditRejection,
  validDay,
} from './record-edits';
import { slotKey } from './record-edit-rules';
import { slotIndex } from './record-edits-bulk';
import { sameReading } from './review-slots';
import { isPairRefusal, PRESSURE_NEEDS_BOTH } from './pressure-halves';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { CANONICAL_UNITS, unitSystemOf, type MetricType } from './units';
import { getDisplayLabel } from './units-display';
import { reportedToCanonical } from './units-reported';
import { comparatorOf, formatValue, withComparator, type Comparator } from './lab-limits';
import { importHint, refusedNote, SHARED_QUOTA_HINT } from './import-hints';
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

function alreadyImportedHint(match: ImportedMatch | null): string {
  // Never echo a hidden document's date or name. Name a file, never a title.
  if (!match || !isReadableRow('documents', match.row)) return 'Already in the record. Nothing to do.';
  const when = match.row.date ?? dayOf(match.row.addedAt);
  const as = match.row.sourceFileName ? ` as ${oneLine(match.row.sourceFileName)}` : '';
  if (match.by === 'hash') return `Already in the record: the same file was filed on ${when}${as}. Nothing to do.`;
  if (match.by === 'name_date') {
    return `A file with this name and date was filed on ${match.row.addedAt ? dayOf(match.row.addedAt) : when}. Nothing from this one was saved. ` +
      'If it is the same file, there is nothing to do. If it is another page or report, send it again under a different name; adding only a number such as (2) is not enough.';
  }
  return `A file with this name was filed on ${when}${as}, and that row carries no fingerprint to tell the two apart. Rename the file to import it.`;
}

function fromDocument(text: string | undefined | null): string | undefined {
  const clean = oneLine(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_DOCUMENT_TEXT);
  return clean || undefined;
}

function slotFor(
  existing: FileMeasurement | FileLabValue | undefined,
  candidate: Omit<ImportCandidate, 'id' | 'sameDayAs' | 'slot'>,
  now: string,
  maxAgeDays: number | undefined,
): ImportCandidate['slot'] {
  if (!existing) return { state: 'free' };
  // An unreadable row holds the day. Never show or compare its value.
  if (!readableSlotRow(existing)) return { state: 'held_different', existingRowId: existing.id, replaceable: false };
  const equal = 'metricType' in existing || isCoreRow(existing)
    ? sameReading(
      { valueSI: existing.value, comparator: existing.comparator },
      { valueSI: candidate.value, comparator: candidate.comparator },
    )
    : sameLabQuantity(
      { name: existing.metricName, value: existing.value, unit: existing.unit, comparator: existing.comparator },
      { name: candidate.printedName ?? candidate.metric, value: candidate.value, unit: candidate.unit, comparator: candidate.comparator },
    );
  if (equal) return { state: 'held_equal', existingRowId: existing.id, existingValue: existing.value };
  const age = daysBetween(dayOf(existing.recordedAt ?? ''), dayOf(now));
  return {
    state: 'held_different', existingRowId: existing.id, existingValue: existing.value,
    replaceable: maxAgeDays === undefined || age <= maxAgeDays,
  };
}

function dayFault(day: string, ctx: EditContext): EditRejection | null {
  const resolved = resolveRecordedAt(day, ctx);
  return typeof resolved === 'string' ? null : resolved;
}

type PreparedImport = { payload: ImportPayload; files: Array<z.infer<typeof importFileOutput>>; unrecognized: string[]; refused: number };

function splitReportNote(route: ImportRoute, values: number): string[] {
  return route === 'assistant' && values > 0
    ? ['If the report has result lines this call did not carry, send them now with the same sourceFileName, before any commit: once filed, the report reads as already imported.']
    : [];
}

// Keep document text out of the instructions the assistant follows.
export function extractNext(prepared: PreparedImport, remaining: string[], route: ImportRoute): string {
  const { payload, files } = prepared;
  const tool = route === 'assistant' ? 'file_results' : 'import_documents';
  const lines: string[] = [];
  const count = (state: ImportCandidate['slot']['state']) => payload.candidates.filter((c) => c.slot.state === state).length;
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
    if (payload.candidates.some((c) => c.slot.state === 'held_different' && c.slot.existingValue !== undefined)) {
      lines.push('For each one that differs, show the user what the record holds, with its own unit and sign, from read_record: existingValue is only the stored number.');
    }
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

// Defer whole reports when possible. Once filed, a report is `already_imported`
// and any rows left out can never be offered again.
export function fitReceipt(bundle: ImportBundle, ctx: EditContext): { bundle: ImportBundle; deferred: string[] } {
  const files: ExtractedFile[] = [];
  const deferred: string[] = [];
  const seenBytes = new Set<string>();
  let held = 0;
  for (const read of bundle.files) {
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

function labReportDay(name: string, result: UnifiedExtractionResult, bundle: ImportBundle, ctx: EditContext): { day: string | null; refused?: EditRejection } {
  const given = bundle.fileDates?.[name];
  const own = given === undefined ? null : resolveRecordedAt(given, ctx);
  if (typeof own === 'string') return { day: own };
  return own ? { day: null, refused: own } : { day: validDay(result.reportDate, ctx) };
}

function firstRows(result: UnifiedExtractionResult, n: number): UnifiedExtractionResult {
  const values = result.values.slice(0, n);
  const additionalValues = result.additionalValues.slice(0, n - values.length);
  const cut = result.values.length + result.additionalValues.length - values.length - additionalValues.length;
  return { ...result, values, additionalValues, droppedValueCount: (result.droppedValueCount ?? 0) + cut };
}

// Core values are stored in canonical units and shown in the record's unit system.
export function prepareImport(
  file: RoadmapFile,
  bundle: ImportBundle,
  ctx: EditContext & { maxCorrectionAgeDays?: number | undefined; payloadId: string },
): PreparedImport {
  const latestDay = ctx.latestDay ?? localDay(ctx.now);
  const system = unitSystemOf(file.profile);
  const files: Array<z.infer<typeof importFileOutput>> = [];
  const candidates: ImportCandidate[] = [];
  const documents: ImportDocument[] = [];
  const unrecognized: string[] = [];
  const held = slotIndex(file);
  const seenSlots = new Map<string, string>();
  const seenBytes = new Map<string, string>();

  for (const read of bundle.files) {
    const name = read.name;
    if (read.status === 'already_imported') {
      files.push({ name, status: read.status, hint: alreadyImportedHint(isAlreadyImported(file, name, read.contentHash ?? '', read.date)) });
      continue;
    }
    if (read.status !== 'extracted' || !read.result) {
      files.push({ name, status: read.status, ...(read.reason ? { reason: read.reason } : null), hint: read.sharedLimit ? SHARED_QUOTA_HINT : importHint(read.reason) });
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
    // File metadata only. Leave the document text behind.
    let doc: Pick<ImportDocument, 'type' | 'title' | 'summary' | 'date'>;

    if (result.classification === 'lab_report') {
      // `no_date` would ask for the date the user just gave.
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
        candidates.push({ id, ...candidate, ...(first ? { sameDayAs: first } : null), slot: slotFor(held.get(slot), candidate, ctx.now, ctx.maxCorrectionAgeDays) });
      };
      const printed = (value: { printedName?: string }) => (value.printedName ? { printedName: oneLine(value.printedName).slice(0, MAX_NAME_LENGTH) } : null);
      // On the folder route, a row's own day marks a previous-results column.
      const previousColumn = (value: { recordedAt?: string | undefined }) => bundle.route !== 'assistant' && !!value.recordedAt;
      // Judge blood pressure halves together per report, never in isolation.
      const offerCore = (
        metric: MetricType, own: string, reported: { value: number; unit?: string }, label: string,
        value: { confidence: ImportCandidate['confidence']; question?: string | undefined; printedName?: string; comparator?: Comparator },
      ) => {
        const check = bundle.checked ? null : appendMeasurement(file, { metricType: metric, ...reported, recordedAt: own, now: ctx.now, latestDay });
        if (check && !check.ok && check.reason !== 'slot-occupied' && !isPairRefusal(check.message)) {
          unrecognized.push(`${label}: ${oneLine(check.message)}`);
          return;
        }
        const valueSI = reported.unit === undefined ? reported.value : reportedToCanonical(metric, reported.value, reported.unit)?.valueSI;
        if (valueSI === undefined) return;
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
        const named = bloodTestKeyOf(value.name);
        if (named && named !== 'creatinine') {
          offerCore(named, own, { value: value.value, unit: value.unit }, oneLine(value.name).slice(0, MAX_NAME_LENGTH),
            { confidence: value.confidence ?? 'high', question: value.question, printedName: value.printedName ?? value.name, ...comparatorOf(value) });
          continue;
        }
        // An extra creatinine has no catalogue entry to check, only its day.
        const check = bundle.checked ? null : named ? dayFault(own, { ...ctx, latestDay }) : appendLabValue(file, {
          metricName: value.name, value: value.value, unit: value.unit, referenceLow: value.referenceLow, referenceHigh: value.referenceHigh,
          recordedAt: own, now: ctx.now, latestDay,
        });
        if (check && !check.ok && check.reason !== 'slot-occupied') {
          unrecognized.push(`${oneLine(value.name).slice(0, MAX_NAME_LENGTH)}: ${oneLine(check.message)}${check.bound ? `. ${ASK_NOT_RESEND}` : ''}`);
          continue;
        }
        const metric = labSlotKey(labNameForUnit(value.name, value.unit)); // A count reported in % uses the share's name.
        const unit = oneLine(value.unit).slice(0, MAX_NAME_LENGTH);
        const display = withComparator(String(value.value), value.comparator);
        // Commit under the name the dry run accepted. Using the slot key `urea`
        // would lose the mg/dL conversion for `BUN` and discard the value.
        offer(slotKey('lab', metric, own), {
          kind: 'lab', metric, value: value.value, unit, displayValue: display, displayUnit: unit, ...comparatorOf(value),
          recordedAt: own, confidence: value.confidence ?? 'high',
          referenceLow: value.referenceLow ?? null, referenceHigh: value.referenceHigh ?? null,
          sourceFileName: name, ...printed({ printedName: value.printedName ?? value.name }),
        });
      }
      for (const line of result.unrecognized) unrecognized.push(oneLine(line));
      for (const value of result.refusedValues ?? []) {
        if (!previousColumn(value)) unrecognized.push(oneLine(`${`${value.metric} ${value.value} ${value.unit}`.trim()}: not saved. ${value.reason}`));
      }
      // Report dropped values now. Once filed, the report counts as already imported.
      const n = result.droppedValueCount ?? 0;
      if (n > 0) {
        report.droppedValues = n;
        report.hint = n === 1
          ? '1 value on this report could not be read and was left out. Check the report for it.'
          : `${n} values on this report could not be read and were left out. Check the report for them.`;
      }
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

  // Keep reports separate even on the same day. The commit judges the halves the user picks.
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
  // Every sameDayAs link must resolve even if the first candidate was withheld.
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
  return { payload, files, unrecognized: unrecognized.slice(0, MAX_UNRECOGNIZED_LINES).map((line) => cutText(line, MAX_UNRECOGNIZED_LINE_LENGTH)), refused: unrecognized.length };
}
