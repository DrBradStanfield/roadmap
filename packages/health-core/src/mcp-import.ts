import { DAY_NOT_HAPPENED } from './lab-series';
import { canWriteDay } from './measurement-history';
import { dayOf } from './merge';
import {
  FOLDER_IMPORT_EXTENSIONS,
  isImportableEntryName,
  MAX_FILE_NAME_LENGTH,
  type UnifiedExtractionResult,
} from './lab-extraction';
import { oneLine } from './plan';
import {
  type EditContext,
  stampUpdatedAt,
} from './record-edits';
import { normalizeLabUnit, resolveLabCatalogEntry } from './lab-catalog';
import { slotKey } from './record-edit-rules';
import { slotIndex, type BulkRow, bulkAppendValues } from './record-edits-bulk';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import { isReadableRow } from './readable-rows';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { comparatorOf } from './lab-limits';
import { IMPORT_REFUSALS } from './import-hints';
import { dedupFileName, labRowsByFile, writtenLabRows } from './document-rows';
import { importDocumentRows, isAlreadyImported } from './import-documents';
export { isAlreadyImported, type ImportedMatch } from './import-documents';
import { UNREADABLE_VALUE_TEXT } from './upload-text';
import { type DocumentType, PRESSURE_ORDER } from './validation';
import * as z from './zod-classic';
import {
  type FileResultsRequest,
  type FileResultsSource,
  type ImportCommit,
  type ImportRequest,
  readableSlotRow,
  rowValue,
  ToolContractError,
  type ToolOutcome,
} from './mcp-tool-contract';
import { describe } from './mcp-read-back';
import { folderNudgeOutput, IMPORT_FILE_STATUSES, IMPORT_ROUTES, importCandidateOutput } from './mcp-tool-outputs';
import { ASK_NOT_RESEND, fileResultsBundle } from './mcp-import-file-results';


export type ImportRoute = (typeof IMPORT_ROUTES)[number];
export type ImportFileStatus = (typeof IMPORT_FILE_STATUSES)[number];

// Never include the document text. The website and connector deduplicate
// on `contentHash`, the `sha256-<hex>` of the bytes.
export interface ExtractedFile {
  // Strip control characters. A ZIP member's name is `zip/member`.
  name: string;
  contentHash?: string;
  mimeType?: string;
  status: ImportFileStatus;
  reason?: string;
  // `quota` for the server's shared daily limit, not this connection's own.
  sharedLimit?: true;
  result?: UnifiedExtractionResult;
  // The day of an `already_imported` match by name and date.
  date?: string | null;
  // Only the ZIP's folder-root name can be passed to `fileNames` to reread a member.
  zip?: string;
}

export interface ImportBundle {
  route: ImportRoute;
  files: ExtractedFile[];
  // Pass these folder names as `fileNames` next.
  remaining: string[];
  // The user's date wins over the file's date.
  fileDates?: Record<string, string>;
  // Every value already passed the record's dry run.
  checked?: true;
}

export type ImportCandidate = z.infer<typeof importCandidateOutput>;

// Metadata only, never the document text.
export interface ImportDocument {
  sourceFileName: string;
  contentHash: string;
  mimeType: string;
  type: DocumentType;
  title: string;
  summary?: string;
  date: string | null;
}

// The assistant carries only the receipt id. Verify the MAC so the assistant
// cannot add values the server did not extract.
export interface ImportPayload {
  id: string;
  route: ImportRoute;
  createdAt: string;
  candidates: ImportCandidate[];
  documents: ImportDocument[];
}

export type ImportRefusal = { refusal: string };

// Charge the commit and replacements only after the shared store accepts the claim.
export interface ImportSurface {
  // Absent means no age limit.
  maxCorrectionAgeDays?: number;
  // The calling assistant's pinned label.
  client?: string;
  // The budget starts before the record read. All phases share one deadline in epoch ms.
  budgetMs: number;
  stash(payload: ImportPayload, deadline: number, file: RoadmapFile): Promise<{ receipt: string; receiptFrom?: string; expiresAt: string } | ImportRefusal>;
  open(commit: ImportCommit, file: RoadmapFile, now: string, deadline: number): Promise<ImportPayload | (ImportRefusal & { reason?: 'value-changed' })>;
  claim?(payload: ImportPayload, replacements: number): Promise<string | (() => Promise<boolean>)>;
  discard(payload: ImportPayload, deadline: number): Promise<void>;
  extract?(request: ImportRequest, file: RoadmapFile, deadline: number): Promise<ImportBundle | ImportRefusal>;
}

export const IMPORT_HOSTED_ONLY =
  'import_documents needs a server that can read files and reach the extraction model, and this one cannot. ' +
  'Use the website’s upload, or connect the hosted connector. Nothing was read and nothing was written.';



// A nudged name must match the name `fileNames` takes.
export function importableFileName(name: string): string | null {
  const clean = oneLine(name).slice(0, MAX_FILE_NAME_LENGTH);
  return isImportableEntryName(clean, FOLDER_IMPORT_EXTENSIONS) ? clean : null;
}

export const FOLDER_NUDGE_MAX = 10;

export const FOLDER_NUDGE_HINT =
  'These files in the Dropbox folder are not in the record. Offer to import them (import_documents with fromNudge true), ' +
  'or the user can drop them into this chat; never import unasked. If the user wants a file left alone, commit it with ' +
  'empty accept and replace: it is filed as a document and not offered again.';

// There are no bytes to hash here. A second file named `Results.pdf` looks imported too.
export function folderNudge(file: RoadmapFile, entryNames: string[]): z.infer<typeof folderNudgeOutput> | undefined {
  const filed = new Set(file.documents.filter((d) => isReadableRow('documents', d) && !d.deleted).flatMap((d) => (d.sourceFileName == null ? [] : dedupFileName(d.sourceFileName))));
  const unimported = entryNames
    .flatMap((name) => importableFileName(name) ?? [])
    .filter((name) => !filed.has(dedupFileName(name)))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, FOLDER_NUDGE_MAX);
  return unimported.length ? { unimported, hint: FOLDER_NUDGE_HINT } : undefined;
}

// `correct_value` saves exact numbers and refuses some printed units, so those need an import's replace.
function keptLine(c: ImportCandidate, held: FileMeasurement | FileLabValue): string {
  const { existingValue, replaceable } = c.slot;
  const metric = oneLine(c.metric);
  if (existingValue === undefined) return `Not filed: the record already holds ${UNREADABLE_VALUE_TEXT} for ${metric} on ${c.recordedAt}.`;
  const otherUnit = c.kind === 'lab' && normalizeLabUnit(c.unit) !== normalizeLabUnit(rowValue(held).unit ?? '');
  const wayOn = !replaceable ? 'The user can correct older values in the app.'
    : c.comparator || otherUnit ? `If the new one is right, send that line again with file_results, without sha256, under a different file name (adding only (2) is not enough) and put its id in replace: correct_value ${c.comparator ? 'cannot save a limit' : 'may not take its unit'}.`
      : `If the new one is right, correct the ${c.kind === 'lab' && !resolveLabCatalogEntry(c.metric) ? 'number only, without a unit' : "held value, giving the report's unit"}.`;
  return `Not filed: the record already holds a different ${metric} on ${c.recordedAt}. ${wayOn}`;
}

// Use a fresh record. A changed slot refuses the whole commit.
// `accept` alone is never consent to overwrite.
export function importDocumentsCommit(
  file: RoadmapFile,
  payload: ImportPayload,
  commit: ImportCommit,
  now: string,
  // The receipt is bound to the connection, so the same assistant proposes and commits.
  client?: string,
): ToolOutcome {
  const byId = new Map(payload.candidates.map((c) => [c.id, c]));
  for (const id of [...commit.accept, ...commit.replace]) {
    if (!byId.has(id)) return { status: 'rejected', text: `${oneLine(id)} is not a candidate in this receipt. Nothing was written.` };
  }
  const replace = new Set(commit.replace);
  const chosen = new Set([...commit.accept, ...commit.replace]);
  const held = slotIndex(file);
  const rows: BulkRow[] = [];
  // Keep file names aligned with rows by index for the archive.
  const rowFiles: string[] = [];
  const taken = new Map<string, string>();
  const kept: Array<{ id: string; line: string }> = [];

  for (const id of chosen) {
    const c = byId.get(id)!;
    const slot = slotKey(c.kind, c.metric, c.recordedAt);
    const other = taken.get(slot);
    if (other) {
      return { status: 'rejected', text: `${oneLine(id)} and ${other} both name ${oneLine(c.metric)} on ${c.recordedAt}, and the record keeps one value per metric per day. Pick one. Nothing was written.` };
    }
    taken.set(slot, id);
    const current = held.get(slot);
    const moved = c.slot.state === 'free'
      ? current !== undefined
      : !current || current.id !== c.slot.existingRowId || (readableSlotRow(current) ? current.value : undefined) !== c.slot.existingValue;
    if (moved) {
      return {
        status: 'rejected',
        text: `${oneLine(c.metric)} on ${c.recordedAt} changed in the record since these files were read. Nothing was written. ` +
          'Extract again and show the user the fresh candidates.',
      };
    }
    if (c.slot.state === 'held_equal') continue;
    if (c.slot.state === 'held_different') {
      if (!replace.has(id)) {
        kept.push({ id: c.id, line: keptLine(c, current!) });
        continue;
      }
      // The receipt protects `replaceable`, computed against the age limit at extract.
      if (c.slot.replaceable === false) {
        return { status: 'rejected', reason: 'too-old', text: `${oneLine(id)} (${oneLine(c.metric)} on ${c.recordedAt}) is too old to replace here. Nothing was written. The user can correct older values in the app.` };
      }
    }
    const correctsId = replace.has(id) ? c.slot.existingRowId : undefined;
    // A clock set back since extract can put the day in the future.
    if (!correctsId && !canWriteDay(dayOf(c.recordedAt), now)) {
      return { status: 'rejected', text: `${oneLine(id)} (${oneLine(c.metric)} on ${c.recordedAt}): ${DAY_NOT_HAPPENED} Nothing was written.` };
    }
    rowFiles.push(c.sourceFileName);
    rows.push(c.kind === 'measurement'
      ? { kind: 'measurement', metricType: c.metric, value: c.value, recordedAt: c.recordedAt, source: 'lab_import', ...(correctsId ? { correctsId } : null), ...comparatorOf(c) }
      : {
          // Use the name from the receipt so the write uses the same conversion as the dry run.
          kind: 'lab', metricName: c.printedName ?? c.metric, value: c.value, unit: c.unit,
          referenceLow: c.referenceLow ?? null, referenceHigh: c.referenceHigh ?? null,
          recordedAt: c.recordedAt, source: 'lab_import', ...(correctsId ? { correctsId } : null), ...comparatorOf(c),
        });
  }

  // An empty selection can still file documents. A clinic letter yields no candidates.
  // The document row records the route because both routes use `lab_import`.
  const metadata = payload.route === 'assistant'
    ? { importedVia: 'assistant', ...(client ? { client } : null) }
    : { importedVia: 'connector' };
  const filing = payload.documents.filter((d) => !isAlreadyImported(file, d.sourceFileName, d.contentHash, d.date));
  const base = { phase: 'committed' as const, route: payload.route, files: [], candidates: [], documents: [], unrecognized: [], remaining: [] };
  if (chosen.size === 0 && filing.length === 0) {
    return {
      status: 'ok',
      text: 'Nothing was selected, so nothing was written and the record is unchanged.',
      data: { ...base, next: 'Tell the user nothing was filed.', written: { measurements: 0, labValues: 0, corrections: 0, documents: 0 } },
    };
  }

  const applied = bulkAppendValues(file, rows, now);
  const pressure = applied.measurementRefusals.find((r) => r.message === PRESSURE_ORDER || r.message === PRESSURE_NEEDS_BOTH);
  if (pressure) {
    const day = dayOf(rows[pressure.index].recordedAt);
    return {
      status: 'rejected',
      text: (pressure.message === PRESSURE_ORDER
        ? `The selection would leave the blood pressure on ${day} with the top number (systolic) at or below the bottom number (diastolic). `
        : `The selection would leave the blood pressure on ${day} with one number. ${PRESSURE_NEEDS_BOTH} `) +
        'Nothing was written. Accept or replace both halves of that blood pressure, or neither.',
    };
  }
  if (applied.measurementRefusals.length) {
    return { status: 'rejected', text: 'A selected core measurement is invalid or outside the accepted range. Nothing was written. Extract again and review the values.' };
  }
  if (applied.skippedDuplicates > 0) throw new ToolContractError('import commit skipped a row its own slot check accepted');
  // Report every refused lab row. Other rows can still be saved.
  const listed = (refused: typeof applied.refused) => refused.map((r) => `${oneLine(r.key)}: ${oneLine(r.message)}`).join('; ');
  // A refused number is the person's to settle. Do not suggest another unit.
  const unknownSpellings = applied.refused.filter((r) => !r.fault);
  const refusedNumbers = applied.refused.filter((r) => r.fault);
  const { rows: docs, documents } = importDocumentRows(applied.file, filing, labRowsByFile(writtenLabRows(applied), rowFiles), metadata, now);
  const next = docs.length ? stampUpdatedAt({ ...applied.file, documents: [...documents, ...docs] }, now) : applied.file;

  const written = {
    measurements: applied.saved.filter((r) => 'metricType' in r && !r.correctsId).length,
    labValues: applied.saved.filter((r) => 'metricName' in r && !r.correctsId).length,
    corrections: applied.saved.filter((r) => r.correctsId).length,
    documents: docs.length,
  };
  const lines = [
    ...applied.saved.map((row) => describe(row.correctsId ? 'Replaced' : 'Filed', [row], applied.file)),
    ...kept.map((k) => k.line),
    ...(unknownSpellings.length ? [`Not filed — ${listed(unknownSpellings)}. Tell the user, and offer to add these with the unit the catalogue takes.`] : []),
    ...(refusedNumbers.length ? [`Not filed — ${listed(refusedNumbers)}.${refusedNumbers.some((r) => r.bound) ? ` ${ASK_NOT_RESEND}` : ''}`] : []),
    ...docs.map((d) => `Filed document “${oneLine(d.title)}” (${d.type}${d.date ? `, ${d.date}` : ''}) from ${oneLine(d.sourceFileName ?? '')}`),
    `${written.measurements + written.labValues} value(s) added, ${written.corrections} replaced, ${docs.length} document(s) filed. ` +
      'If another device wrote the same day at the same moment, the newer row wins and the other stays in history.',
  ];
  const changed = next !== file;
  return {
    status: 'ok',
    ...(changed ? { file: next } : null),
    text: lines.join('\n'),
    data: { ...base, next: `Tell the user what was filed.${kept.length ? ` Not filed, because the record already holds another value on that day: ${kept.map((k) => k.id).join(', ')}. Tell the user that too.` : ''}`, written },
  };
}

export interface ImportTool<R = unknown> {
  malformed(path: string): keyof typeof IMPORT_REFUSALS;
  // A commit may not accompany a source.
  hasSource(request: R): boolean;
  // Check before opening the record or charging anything. Null means complete.
  incomplete(request: R): string | null;
  bundle(request: R, file: RoadmapFile, surface: ImportSurface, ctx: EditContext & { deadline: number }): ImportBundle | ImportRefusal | Promise<ImportBundle | ImportRefusal>;
}

export const importDocumentsTool: ImportTool<ImportRequest> = {
  malformed: (path) => (path === 'commit' ? 'commit' : 'arguments'),
  hasSource: (request) => Boolean(request.fileNames),
  incomplete: () => null,
  async bundle(request, file, surface, ctx) {
    if (!surface.extract) return { refusal: IMPORT_HOSTED_ONLY };
    const bundle = await surface.extract(request, file, ctx.deadline);
    if ('refusal' in bundle) return bundle;
    // ChatGPT's tool renderer drops a map-shaped parameter. Send a list of pairs.
    return { ...bundle, ...(request.fileDates ? { fileDates: Object.fromEntries(request.fileDates.map((d) => [d.file, d.date])) } : null) };
  },
};

export const fileResultsTool: ImportTool<FileResultsRequest> = {
  malformed: (path) => (path === 'commit' ? 'commit' : 'fileResults'),
  hasSource: (request) => Boolean(request.sourceFileName || request.values || request.document),
  incomplete: (request) => (request.sourceFileName && request.classification ? null : IMPORT_REFUSALS.fileResults),
  bundle: (request, file, _surface, ctx) => fileResultsBundle(request as FileResultsSource, file, ctx),
};
