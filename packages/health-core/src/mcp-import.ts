/**
 * The import pipeline: `import_documents` (extract, then commit; US-35) and
 * `file_results` (US-36). Split out of `mcp-tools.ts`, which re-exports it
 * (issue #429). This file holds the shared types, the surface, the folder
 * nudge, the commit and the two tool definitions; the extract phase is in
 * `mcp-import-extract.ts` and `file_results` rows in `mcp-import-file-results.ts`.
 */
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
import { slotKey } from './record-edit-rules';
import { slotIndex, type BulkRow, bulkAppendValues } from './record-edits-bulk';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import { isReadableRow } from './readable-rows';
import type { RoadmapFile } from './roadmap-file';
import { comparatorOf } from './lab-limits';
import { IMPORT_REFUSALS } from './import-hints';
import { dedupFileName, labRowsByFile, writtenLabRows } from './document-rows';
import { importDocumentRows, isAlreadyImported } from './import-documents';
export { isAlreadyImported, type ImportedMatch } from './import-documents';
import { type DocumentType, PRESSURE_ORDER } from './validation';
import * as z from './zod-classic';
import {
  describe,
  type FileResultsRequest,
  type FileResultsSource,
  type ImportCommit,
  type ImportRequest,
  readableSlotRow,
  ToolContractError,
  type ToolOutcome,
} from './mcp-tool-contract';
import { folderNudgeOutput, IMPORT_FILE_STATUSES, IMPORT_ROUTES, importCandidateOutput } from './mcp-tool-outputs';
import { ASK_NOT_RESEND, fileResultsBundle } from './mcp-import-file-results';

// ---------------------------------------------------------------------------
// import_documents — extract, then commit (US-35)
// ---------------------------------------------------------------------------

export type ImportRoute = (typeof IMPORT_ROUTES)[number];
export type ImportFileStatus = (typeof IMPORT_FILE_STATUSES)[number];

/**
 * One file as the surface read it. `result` is the extraction, present only
 * when `extracted`; the text of the document never comes with it — what the
 * tool layer needs is numbers, dates and a classification. `contentHash` is
 * the record's own document key (`sha256-<hex>` of the bytes), so the website
 * and the connector dedup on ONE field (AC6); a row that never had bytes
 * carries neither it nor a type.
 */
export interface ExtractedFile {
  /** The file's own name, control characters stripped, as `sourceFileName`; a ZIP member's is `zip/member`, as on the website. */
  name: string;
  contentHash?: string;
  mimeType?: string;
  status: ImportFileStatus;
  reason?: string;
  result?: UnifiedExtractionResult;
  /** The day an `already_imported` match was made on, when it was by name and date (US-36 AC5). */
  date?: string | null;
  /** A ZIP member's ZIP, as the folder lists it: the name `fileNames` takes to read the member again (US-35 AC7a). */
  zip?: string;
}

/** Everything one extract call read, and what it did not reach (AC2). */
export interface ImportBundle {
  route: ImportRoute;
  files: ExtractedFile[];
  /** Folder-route names not reached inside the budget: pass them as `fileNames` next. */
  remaining: string[];
  /** The user's own answer to "what date was this test?", per file name (AC13); it wins over the file's date. */
  fileDates?: Record<string, string>;
  /** Every value already passed the record's own dry run, worded per row (US-36 AC2): `prepareImport` need not run it again. */
  checked?: true;
}

export type ImportCandidate = z.infer<typeof importCandidateOutput>;

/** A document as the commit will file it: metadata only, never its text (AC9). */
export interface ImportDocument {
  sourceFileName: string;
  contentHash: string;
  mimeType: string;
  type: DocumentType;
  title: string;
  summary?: string;
  date: string | null;
}

/**
 * What an extract parks for its commit — in the user's own folder, as
 * `imports/pending-<id>.json`, where the record itself lives. The receipt the
 * assistant carries is its id; the file holds the MAC over it; nothing an assistant sends can
 * put a value in here that the server did not extract (AC7).
 */
export interface ImportPayload {
  id: string;
  route: ImportRoute;
  createdAt: string;
  candidates: ImportCandidate[];
  documents: ImportDocument[];
}

export type ImportRefusal = { refusal: string };

/**
 * Reading files and parking a payload need a network, a model key and a
 * folder to write to — the hosted server has all three, the stdio server has
 * none (AC11). So the surface hands them in, the way `fileFeedback` hands in
 * a GitHub token, and the tool layer stays pure: it slots candidates and
 * applies a selection. The proposal pays its base charge through `beforeCall`
 * and the surface charges per file extracted. For a commit, `open` verifies
 * the receipt and `claim` charges the base cost and replacements only after
 * the shared store accepts the claim.
 */
export interface ImportSurface {
  /** The oldest value a `replace` may correct, in days — the hosted 90-day rule. Absent: no limit. */
  maxCorrectionAgeDays?: number;
  /** The pinned label of the assistant calling, stamped on the document row at commit (US-36 AC5). */
  client?: string;
  /**
   * One call's whole budget, ms (AC5). `runImport` starts the clock before the
   * record is read and hands every phase the same `deadline` (epoch ms): the
   * record's read and write go through `SyncManager` under `deadlineSignal`,
   * and the surface bounds its own I/O the same way. Nothing an import does
   * runs past it.
   */
  budgetMs: number;
  stash(payload: ImportPayload, deadline: number, file: RoadmapFile): Promise<{ receipt: string; receiptFrom?: string; expiresAt: string } | ImportRefusal>;
  open(commit: ImportCommit, file: RoadmapFile, now: string, deadline: number): Promise<ImportPayload | (ImportRefusal & { reason?: 'value-changed' })>;
  /** Claim a validated import and return its release function or a refusal. */
  claim?(payload: ImportPayload, replacements: number): Promise<string | (() => Promise<boolean>)>;
  discard(payload: ImportPayload, deadline: number): Promise<void>;
  /**
   * READ files: the folder route needs a listing, a download and the
   * extraction model, which only the hosted server has (AC11). Absent,
   * `import_documents` refuses in words; `file_results` needs none of it —
   * the assistant read the file — so it runs on the stdio server too (US-36).
   */
  extract?(request: ImportRequest, file: RoadmapFile, deadline: number): Promise<ImportBundle | ImportRefusal>;
}

export const IMPORT_HOSTED_ONLY =
  'import_documents needs a server that can read files and reach the extraction model, and this one cannot. ' +
  'Use the website’s upload, or connect the hosted connector. Nothing was read and nothing was written.';



/**
 * A folder entry as both the import and the nudge read it (US-35 AC2, US-37
 * AC1): printable, bounded to a file name — so a nudged name is one
 * `fileNames` will match — and only when it is a lab file. Null otherwise.
 */
export function importableFileName(name: string): string | null {
  const clean = oneLine(name).slice(0, MAX_FILE_NAME_LENGTH);
  return isImportableEntryName(clean, FOLDER_IMPORT_EXTENSIONS) ? clean : null;
}

/** Names one nudge carries, at most; the folder can hold more. */
export const FOLDER_NUDGE_MAX = 10;

/** The one fixed sentence a nudge carries (US-37 AC1, AC3): the way in, and the way to make a file stop being offered. */
export const FOLDER_NUDGE_HINT =
  'These files in the Dropbox folder are not in the record. Offer to import them (import_documents with fromNudge true), ' +
  'or the user can drop them into this chat; never import unasked. If the user wants a file left alone, commit it with ' +
  'empty accept and replace: it is filed as a document and not offered again.';

/**
 * What a read adds on a Dropbox connection (US-37): the folder-root names the
 * folder route would read that no live document row names. Pure — the
 * surface lists and hands the names in — and `undefined` when there is
 * nothing to offer, so the field is absent rather than empty.
 *
 * The nudge's own rule (AC1): a live row this build reads (US-65 AC3c) with this `sourceFileName`, hashed
 * or not. `isAlreadyImported`'s name rule matches hashless rows only, by
 * design (twins named `Results.pdf`); here there are no bytes to hash, and
 * that rule would nag every folder-imported file forever. The trade-off runs
 * the other way: a second `Results.pdf` looks imported and is silent, which
 * is why the sentence says "not in your record", never "new".
 */
export function folderNudge(file: RoadmapFile, entryNames: string[]): z.infer<typeof folderNudgeOutput> | undefined {
  const filed = new Set(file.documents.filter((d) => isReadableRow('documents', d) && !d.deleted).flatMap((d) => (d.sourceFileName == null ? [] : dedupFileName(d.sourceFileName))));
  const unimported = entryNames
    .flatMap((name) => importableFileName(name) ?? [])
    .filter((name) => !filed.has(dedupFileName(name)))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, FOLDER_NUDGE_MAX);
  return unimported.length ? { unimported, hint: FOLDER_NUDGE_HINT } : undefined;
}

/**
 * The commit (AC8): apply the user's selection to a FRESH record, all or
 * nothing. A `held_different` id in `accept` but not in `replace` writes
 * nothing — silence is not consent to overwrite. A slot whose active row moved
 * since the extract (another device wrote) refuses the WHOLE commit, naming
 * the slot, and the assistant extracts again. Rows land through the same bulk
 * rule the website's review table saves with, carrying `source: lab_import`.
 */
export function importDocumentsCommit(
  file: RoadmapFile,
  payload: ImportPayload,
  commit: ImportCommit,
  now: string,
  /** The pinned label of the assistant committing — the proposing one too, since the receipt is bound to the connection (US-36 AC5). */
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
  /** Each row's file, by index: its archive row lists the rows it wrote (US-14 AC10). */
  const rowFiles: string[] = [];
  /** Slot → the chosen id that took it: two files can offer one day, the record keeps one value (AC6). */
  const taken = new Map<string, string>();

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
      if (!replace.has(id)) continue;
      // The age rule, enforced once: `replaceable` was computed at extract
      // against this surface's limit, and the receipt's hash keeps it honest.
      if (c.slot.replaceable === false) {
        return { status: 'rejected', reason: 'too-old', text: `${oneLine(id)} (${oneLine(c.metric)} on ${c.recordedAt}) is too old to replace here. Nothing was written. The user can correct older values in the app.` };
      }
    }
    const correctsId = replace.has(id) ? c.slot.existingRowId : undefined;
    // The extract checked the day; a clock set back since can make it one no one has reached (US-03 AC18).
    if (!correctsId && !canWriteDay(dayOf(c.recordedAt), now)) {
      return { status: 'rejected', text: `${oneLine(id)} (${oneLine(c.metric)} on ${c.recordedAt}): ${DAY_NOT_HAPPENED} Nothing was written.` };
    }
    rowFiles.push(c.sourceFileName);
    rows.push(c.kind === 'measurement'
      ? { kind: 'measurement', metricType: c.metric, value: c.value, recordedAt: c.recordedAt, source: 'lab_import', ...(correctsId ? { correctsId } : null), ...comparatorOf(c) }
      : {
          // The name the receipt was built from, not the slot key it folds to:
          // the conversion at the write must be the one the dry run offered.
          kind: 'lab', metricName: c.printedName ?? c.metric, value: c.value, unit: c.unit,
          referenceLow: c.referenceLow ?? null, referenceHigh: c.referenceHigh ?? null,
          recordedAt: c.recordedAt, source: 'lab_import', ...(correctsId ? { correctsId } : null), ...comparatorOf(c),
        });
  }

  // Documents need no selection: a clinic letter yields no candidates, and
  // the only commit it can get is an empty one. The no-op is "nothing chosen
  // AND nothing left to file".
  // The route is the audit trail (US-36 AC5): rows keep `source: lab_import`
  // (a document the user reviewed), and the document row says which way it
  // came and, on the assistant route, which assistant read it.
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
        : `The selection would leave the blood pressure on ${day} with one number. ${PRESSURE_NEEDS_BOTH} `) + // US-02 AC16
        'Nothing was written. Accept or replace both halves of that blood pressure, or neither.',
    };
  }
  if (applied.measurementRefusals.length) {
    return { status: 'rejected', text: 'A selected core measurement is invalid or outside the accepted range. Nothing was written. Extract again and review the values.' };
  }
  if (applied.skippedDuplicates > 0) throw new ToolContractError('import commit skipped a row its own slot check accepted');
  // A unit the catalogue does not know for that test is refused at the write
  // (US-21 phase 3). Said out loud, never dropped quietly: the user chose that
  // row, and a value that vanishes between the review and the record is the
  // failure this whole rule exists to prevent.
  const listed = (refused: typeof applied.refused) => refused.map((r) => `${oneLine(r.key)}: ${oneLine(r.message)}`).join('; ');
  // A refusal for the number (US-21 AC15) is the person's to settle: no offer of another unit.
  const unknownSpellings = applied.refused.filter((r) => !r.fault);
  const refusedNumbers = applied.refused.filter((r) => r.fault);
  // Rows by `importDocumentRows` (import-documents.ts): the archive row lists what each file wrote (US-14 AC10).
  const { rows: docs, documents } = importDocumentRows(applied.file, filing, labRowsByFile(writtenLabRows(applied), rowFiles), metadata, now);
  const next = docs.length ? stampUpdatedAt({ ...applied.file, documents: [...documents, ...docs] }, now) : applied.file;

  const written = {
    measurements: applied.saved.filter((r) => 'metricType' in r && !r.correctsId).length,
    labValues: applied.saved.filter((r) => 'metricName' in r && !r.correctsId).length,
    // Counted from what the write saved: a replacement it refused replaced nothing (US-21 AC15).
    corrections: applied.saved.filter((r) => r.correctsId).length,
    documents: docs.length,
  };
  const lines = [
    describe('Filed', applied.saved),
    ...(unknownSpellings.length ? [`Not filed — ${listed(unknownSpellings)}. Tell the user, and offer to add these with the unit the catalogue takes.`] : []),
    ...(refusedNumbers.length ? [`Not filed — ${listed(refusedNumbers)}.${refusedNumbers.some((r) => r.bound) ? ` ${ASK_NOT_RESEND}` : ''}`] : []),
    ...docs.map((d) => `Filed document “${oneLine(d.title)}” (${d.type}${d.date ? `, ${d.date}` : ''}) from ${oneLine(d.sourceFileName ?? '')}`),
    `${written.measurements + written.labValues} value(s) added, ${written.corrections} replaced, ${docs.length} document(s) filed. ` +
      'If another device wrote the same day at the same moment, the newer row wins and the other stays in history.',
  ].filter(Boolean);
  const changed = next !== file;
  return {
    status: 'ok',
    ...(changed ? { file: next } : null),
    text: lines.join('\n'),
    data: { ...base, next: 'Tell the user what was filed.', written },
  };
}

/**
 * How a tool that runs through the import surface reads its request (US-35,
 * US-36): declared per tool, like `cost`, so `runImport` compares no names.
 * `R` is the tool's parsed request; the definition list holds them untyped.
 */
export interface ImportTool<R = unknown> {
  /** Which refusal a malformed call gets, by the first failing field (AC13). */
  malformed(path: string): keyof typeof IMPORT_REFUSALS;
  /** True when the request names something to read — a source, which a commit may not ride beside. */
  hasSource(request: R): boolean;
  /** A source too incomplete to read, in words; null when it is whole. Checked before the record opens or anything is charged. */
  incomplete(request: R): string | null;
  /** What was read: the surface's own reading (the folder route) or the assistant's (`file_results`). */
  bundle(request: R, file: RoadmapFile, surface: ImportSurface, ctx: EditContext & { deadline: number }): ImportBundle | ImportRefusal | Promise<ImportBundle | ImportRefusal>;
}

export const importDocumentsTool: ImportTool<ImportRequest> = {
  malformed: (path) => (path === 'commit' ? 'commit' : 'arguments'),
  hasSource: (request) => Boolean(request.fileNames),
  incomplete: () => null,
  async bundle(request, file, surface, ctx) {
    // Reading files is the surface's; without a reader (the stdio server, AC11) the tool refuses in words.
    if (!surface.extract) return { refusal: IMPORT_HOSTED_ONLY };
    const bundle = await surface.extract(request, file, ctx.deadline);
    if ('refusal' in bundle) return bundle;
    // A list of pairs on the wire (ChatGPT's tool renderer drops a map-shaped
    // param, and the model then declares the field missing; live 2026-09-07), a map here.
    return { ...bundle, ...(request.fileDates ? { fileDates: Object.fromEntries(request.fileDates.map((d) => [d.file, d.date])) } : null) };
  },
};

export const fileResultsTool: ImportTool<FileResultsRequest> = {
  malformed: (path) => (path === 'commit' ? 'commit' : 'fileResults'),
  hasSource: (request) => Boolean(request.sourceFileName || request.values || request.document),
  incomplete: (request) => (request.sourceFileName && request.classification ? null : IMPORT_REFUSALS.fileResults),
  // The assistant read the file: nothing to download, nothing to extract (US-36 AC6).
  bundle: (request, file, _surface, ctx) => fileResultsBundle(request as FileResultsSource, file, ctx),
};
