import { mayHaveLanded } from './write-refusal';
import { ConflictError, StorageError, deadlineSignal } from './adapter';
import { latestDayOnEarth } from './merge';
import { appendLabValue, appendMeasurement, type EditContext, correctValue } from './record-edits';
import { appendPressurePair } from './record-edits-pressure';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import { type FileLabValue, type RoadmapFile } from './roadmap-file';
import type { SyncManager } from './sync-manager';
import { IMPORT_REFUSALS } from './import-hints';
import { type McpRefusalReason } from './mcp-vocab';
import { zod3Message } from './zod-message';
import * as z from './zod-classic';
import { asText, readableView } from './readable-rows';
import {
  addLabValuesInput,
  addMeasurementInput,
  correctValueInput,
  fileResultsInput,
  getPlanInput,
  type ImportCommit,
  importDocumentsInput,
  readRecordInput,
  reportFeedbackInput,
  rowValue,
  ToolContractError,
  type ToolOutcome,
  updateProfileInput,
} from './mcp-tool-contract';
import {
  addLabValuesOutput,
  addMeasurementOutput,
  correctValueOutput,
  getPlanOutput,
  importDocumentsOutput,
  readRecordOutput,
  reportFeedbackOutput,
  updateProfileOutput,
} from './mcp-tool-outputs';
import { type FeedbackFiler, fileFeedback, reportFeedback } from './mcp-feedback';
import { importDocumentsCommit, type ImportSurface, type ImportTool } from './mcp-import';
import { extractNext, fitReceipt, prepareImport } from './mcp-import-extract';
import { MCP_TOOLS } from './mcp-tool-catalogue';
import { describe } from './mcp-read-back';
import { batchRejection, rejection } from './mcp-refusals';
import { updateProfile } from './profile-edits';
import { getPlan, readRecord } from './mcp-read-tools';

export interface GuardRefusal {
  text: string;
  reason: McpRefusalReason;
}

function refusalAnswer(outcome: Exclude<ToolOutcome, { status: 'ok' }>): ToolAnswer {
  const reason = outcome.status === 'invalid-args' ? 'malformed' : (outcome.reason ?? 'other');
  return { text: outcome.text, isError: true, reason };
}

const SEND_BOTH = ' Send both in one add_measurement call: metricType systolic_bp, the top number as value and the bottom number as diastolic.';
const withPairHint = <T extends { text: string }>(message: string, refused: T): T =>
  (message.startsWith(PRESSURE_NEEDS_BOTH) ? { ...refused, text: refused.text + SEND_BOTH } : refused);

export function addMeasurement(
  file: RoadmapFile,
  request: z.infer<typeof addMeasurementInput>,
  ctx: EditContext,
): ToolOutcome {
  const { diastolic, ...one } = request;
  if (diastolic !== undefined && one.metricType !== 'systolic_bp') {
    return { status: 'rejected', reason: 'invalid-value', text: 'diastolic goes with metricType systolic_bp, the top number as value. Nothing was written.' };
  }
  const result = diastolic === undefined
    ? appendMeasurement(file, { ...one, ...ctx })
    : appendPressurePair(file, { systolic: one.value, diastolic, unit: one.unit, recordedAt: one.recordedAt, ...ctx });
  if (!result.ok) {
    const refused = rejection(result, file);
    return withPairHint(result.message, refused);
  }
  const [row, paired] = 'rows' in result ? result.rows : [result.row];
  if (!row) throw new Error('Successful measurement needs a row');
  return {
    status: 'ok',
    file: result.file,
    text: describe('Added', paired ? [row, paired] : [row], result.file),
    data: { id: row.id, metricType: 'metricType' in row ? row.metricType : row.metricName, ...rowValue(row), ...(paired ? { diastolicId: paired.id } : null) },
  };
}

/** All-or-nothing batch: the first rejection stops the call and writes nothing. */
export function addLabValues(
  file: RoadmapFile,
  request: z.infer<typeof addLabValuesInput>,
  ctx: EditContext,
): ToolOutcome {
  let next = file;
  const rows: FileLabValue[] = [];
  for (const [index, value] of request.values.entries()) {
    const result = appendLabValue(next, { ...value, ...ctx });
    if (!result.ok) return withPairHint(result.message, batchRejection(result, index, value.metricName, rows, next));
    next = result.file;
    rows.push(result.row);
  }
  return {
    status: 'ok',
    file: next,
    text: describe('Added', rows, next),
    data: {
      rows: rows.map((row) => ({ id: row.id, metricName: row.metricName, ...rowValue(row) })),
    },
  };
}

// expectedValue is the value being replaced. Required on the hosted server, optional locally.
export function correctValueTool(
  file: RoadmapFile,
  request: z.infer<typeof correctValueInput>,
  now: string,
): ToolOutcome {
  const result = correctValue(file, { ...request, now });
  if (!result.ok) {
    const refused = rejection(result, file);
    // ChatGPT may offer add_measurement unasked when the correction target is missing.
    return result.reason === 'not-found' ? { ...refused, text: `${refused.text} Do not add it instead unless the user asks.` } : refused;
  }
  const row = result.row;
  return {
    status: 'ok',
    file: result.file,
    text: describe('Corrected', [row], result.file),
    data: {
      id: row.id,
      correctsId: row.correctsId ?? request.id,
      metric: asText('metricType' in row ? row.metricType : row.metricName),
      ...rowValue(row),
    },
  };
}

/**
 * Extraction charges the hosted write allowance in beforeCall.
 * Commit skips beforeCall so the server verifies the receipt before charging.
 */
async function runImport(
  sync: SyncManager<RoadmapFile>,
  name: ToolName,
  imports: ImportTool,
  args: unknown,
  now: string,
  options: RunToolOptions,
  surface: ImportSurface,
): Promise<ToolAnswer> {
  // Cached ChatGPT tool lists may still pass the removed 'file' argument.
  if (name === 'import_documents' && typeof args === 'object' && args !== null && 'file' in args) {
    return { text: IMPORT_REFUSALS.refresh, isError: true, reason: 'import' };
  }
  const parsed = parseArgs(name, args);
  if (!parsed.ok) return { text: IMPORT_REFUSALS[imports.malformed(parsed.path)], isError: true, reason: 'import' };
  const request = parsed.data as { commit?: ImportCommit };
  if (request.commit && imports.hasSource(parsed.data)) {
    return { text: `${name}: pass commit on its own, without a source. Nothing was written.`, isError: true, reason: 'import' };
  }
  const short = request.commit ? null : imports.incomplete(parsed.data);
  if (short) return { text: short, isError: true, reason: 'import' };
  // The same deadline must cover the record read and write.
  const deadline = Date.now() + surface.budgetMs;
  const signal = deadlineSignal(deadline);
  const file = await sync.load(signal);
  options.onLoad?.(file);
  const latestDay = options.latestDay ?? latestDayOnEarth(now);

  if (request.commit) {
    const opened = await surface.open(request.commit, file, now, deadline);
    if ('refusal' in opened) return { text: opened.refusal, isError: true, reason: opened.reason ?? 'import' };
    const outcome = importDocumentsCommit(file, opened, request.commit, now, surface.client);
    if (outcome.status !== 'ok') return { text: outcome.text, isError: true, reason: ('reason' in outcome && outcome.reason) || 'import' };
    const release = await surface.claim?.(opened, request.commit.replace.length);
    if (typeof release === 'string') return { text: release, isError: true, reason: 'import' };
    let saving = !!outcome.file;
    try {
      const saved = outcome.file ? await sync.save(outcome.file, signal) : null;
      saving = false;
      await surface.discard(opened, deadline);
      return {
        text: saved && options.savedNote ? `${outcome.text}\n${options.savedNote(saved.warning)}` : outcome.text,
        isError: false,
        structured: outcome.data,
      };
    } catch (error) {
      if (!release) throw error;
      const refused = saving && (error instanceof StorageError || error instanceof ConflictError) && !mayHaveLanded(error);
      if (refused && await release().catch(() => false)) throw error;
      const text = 'This receipt has been used. Check the record, then extract again and show the user the fresh candidates.';
      return { text, isError: true, reason: 'no-record' };
    }
  }

  const refusal = options.beforeCall?.(file);
  if (refusal) return { ...refusal, isError: true };
  const bundle = await imports.bundle(parsed.data, file, surface, { now, latestDay, deadline });
  if ('refusal' in bundle) return { text: bundle.refusal, isError: true, reason: 'import' };
  const fits = fitReceipt(bundle, { now, latestDay });
  const remaining = [...new Set([...fits.deferred, ...bundle.remaining])];
  const prepared = prepareImport(file, fits.bundle, { now, latestDay, maxCorrectionAgeDays: surface.maxCorrectionAgeDays, payloadId: crypto.randomUUID() });
  const data: z.infer<typeof importDocumentsOutput> = {
    phase: 'extracted', route: bundle.route, files: prepared.files, candidates: prepared.payload.candidates,
    documents: prepared.payload.documents.map(({ sourceFileName, title, summary, type, date }) => ({ sourceFileName, title, ...(summary ? { summary } : null), type, date })),
    unrecognized: prepared.unrecognized, remaining,
    next: extractNext(prepared, remaining, bundle.route),
  };
  if (prepared.payload.candidates.length || prepared.payload.documents.length) {
    const stashed = await surface.stash(prepared.payload, deadline, file);
    if ('refusal' in stashed) return { text: stashed.refusal, isError: true, reason: 'import' };
    data.receipt = stashed.receipt;
    Object.assign(data, stashed.receiptFrom ? { receiptFrom: stashed.receiptFrom } : null, { receiptExpiresAt: stashed.expiresAt });
  }
  return { text: JSON.stringify(data), isError: false, structured: data };
}

const INPUTS = {
  read_record: readRecordInput,
  get_plan: getPlanInput,
  add_measurement: addMeasurementInput,
  add_lab_values: addLabValuesInput,
  correct_value: correctValueInput,
  update_profile: updateProfileInput,
  report_feedback: reportFeedbackInput,
  import_documents: importDocumentsInput,
  file_results: fileResultsInput,
} as const;

export const OUTPUTS = {
  read_record: readRecordOutput,
  get_plan: getPlanOutput,
  add_measurement: addMeasurementOutput,
  add_lab_values: addLabValuesOutput,
  correct_value: correctValueOutput,
  update_profile: updateProfileOutput,
  report_feedback: reportFeedbackOutput,
  import_documents: importDocumentsOutput,
  file_results: importDocumentsOutput,
} as const;

export type ToolName = keyof typeof INPUTS;

export function isToolName(name: string): name is ToolName {
  return Object.prototype.hasOwnProperty.call(INPUTS, name); // own keys only so prototype properties are rejected
}

/** Tools that must run without opening a record (e.g. bug reports when the record fails to open). */
export const RECORD_FREE_TOOLS: ReadonlySet<ToolName> = new Set(
  MCP_TOOLS.filter((tool) => tool.run === 'record-free').map((tool) => tool.name as ToolName),
);
const RUN_MODE = new Map(MCP_TOOLS.map((tool) => [tool.name, tool.run]));
const IMPORTS = new Map(MCP_TOOLS.flatMap((tool) => (tool.imports ? [[tool.name, tool.imports] as const] : [])));

const EXACT_ONLY: ReadonlySet<ToolName> = new Set(['add_measurement', 'add_lab_values', 'correct_value']);
const LIMIT_WAY_ON =
  ' This tool saves exact numbers only, so a result such as > 60 cannot be sent here, and 60 is not the result. ' +
  'If the user has the report, send it with file_results: for > 60, 60 as value and > as comparator. If not, tell them it was not saved.';

function sentLimit(args: unknown, issues: z.core.$ZodIssue[]): boolean {
  const at = (path: PropertyKey[]) => path.reduce<unknown>((from, key) => (from as Record<PropertyKey, unknown> | undefined)?.[key], args);
  return issues.some((issue) => {
    const field = issue.code === 'unrecognized_keys';
    const sent = at(field ? [...issue.path, 'comparator'] : issue.path);
    if (typeof sent !== 'string') return false;
    if (field) return /^\s*([<>]=?|[≤≥])\s*$/.test(sent);
    // A reference bound typed as "< 300" is not the result.
    return /^(value|newValue|diastolic)$/.test(String(issue.path.at(-1))) && /^\s*[<>≤≥]/.test(sent);
  });
}

function parseArgs<N extends ToolName>(name: N, args: unknown): { ok: true; data: z.infer<(typeof INPUTS)[N]> } | { ok: false; path: string; text: string } {
  const parsed = INPUTS[name].safeParse(args ?? {}, { error: zod3Message });
  if (parsed.success) return { ok: true, data: parsed.data as z.infer<(typeof INPUTS)[N]> };
  const issue = parsed.error.issues[0];
  if (!issue) throw new Error('Invalid tool arguments need an issue');
  return { ok: false, path: String(issue.path[0] ?? ''), text: `${name}: ${[issue.path.join('.'), issue.message].filter(Boolean).join(' — ')}${EXACT_ONLY.has(name) && sentLimit(args, parsed.error.issues) ? `.${LIMIT_WAY_ON}` : ''}` };
}

export function callTool(
  name: ToolName,
  args: unknown,
  context: EditContext & { file: RoadmapFile | undefined; dryRun?: boolean | undefined; canFile?: boolean },
): ToolOutcome {
  const parsed = parseArgs(name, args);
  if (!parsed.ok) return { status: 'invalid-args', text: parsed.text };
  const { file, now } = context;
  if (!file && !RECORD_FREE_TOOLS.has(name)) {
    return { status: 'rejected', text: `${name} needs the health record, and none is open. Check the file path the server was given.` };
  }
  const record = file as RoadmapFile;
  switch (name) {
    case 'report_feedback':
      return reportFeedback(parsed.data as z.infer<typeof reportFeedbackInput>, now, context.dryRun, context.canFile);
    // Writes must preserve what this build cannot read.
    case 'read_record':
      return readRecord(readableView(record).file, parsed.data as z.infer<typeof readRecordInput>);
    case 'get_plan':
      return getPlan(readableView(record).file, now);
    case 'add_measurement':
      return addMeasurement(record, parsed.data as z.infer<typeof addMeasurementInput>, context);
    case 'add_lab_values':
      return addLabValues(record, parsed.data as z.infer<typeof addLabValuesInput>, context);
    case 'correct_value':
      return correctValueTool(record, parsed.data as z.infer<typeof correctValueInput>, now);
    case 'update_profile':
      return updateProfile(record, parsed.data as z.infer<typeof updateProfileInput>, now);
    case 'import_documents':
    case 'file_results':
      return { status: 'rejected', reason: 'import', text: `${name} needs a server that can hold a pending import between two calls, and this call has none. Nothing was written.` };
  }
}

export interface ToolAnswer {
  text: string;
  isError: boolean;
  /** Internal counter only. Never show the user. Unclassified refusals count as other. */
  reason?: McpRefusalReason;
  structured?: unknown;
  /** The dry run proposed a write. Nothing was saved. */
  pendingWrite?: true;
}

export function toolContent(answer: ToolAnswer): Record<string, unknown> {
  return {
    content: [{ type: 'text', text: answer.text }],
    ...(answer.structured === undefined ? null : { structuredContent: answer.structured }),
    ...(answer.isError ? { isError: true } : null),
  };
}

export interface RunToolOptions {
  /**
   * Charge even refused writes against the hosted allowance.
   * Free guesses let an agent try values it does not know.
   */
  beforeCall?(file: RoadmapFile): GuardRefusal | null;
  onLoad?(file: RoadmapFile): void;
  savedNote?(warning?: string): string;
  fileFeedback?: FeedbackFiler;
  /** Latest accepted day (YYYY-MM-DD). The hosted server cannot know the user’s time zone. */
  latestDay?: string;
  importer?: ImportSurface;
  /** Skip saving or filing feedback. Import commits bypass this flag and can still save. */
  dryRun?: boolean;
}

export async function runToolOverSync(
  sync: SyncManager<RoadmapFile>,
  name: string,
  args: unknown,
  now: string,
  options: RunToolOptions = {},
): Promise<ToolAnswer> {
  if (!isToolName(name)) return { text: `No tool named ${name}.`, isError: true, reason: 'malformed' };

  if (RUN_MODE.get(name) === 'record-free') {
    const filer = name === 'report_feedback' && !options.dryRun ? options.fileFeedback : undefined;
    const parsed = filer ? parseArgs('report_feedback', args) : undefined;
    const outcome = filer && parsed?.ok
      ? await fileFeedback(parsed.data, now, filer)
      : callTool(name, args, { file: undefined, now, latestDay: options.latestDay ?? latestDayOnEarth(now), dryRun: options.dryRun, canFile: Boolean(options.fileFeedback) });
    // A file produced without opening a record would be silently lost.
    if (outcome.status === 'ok' && outcome.file) {
      throw new ToolContractError(`${name} produced a file without opening one`);
    }
    return outcome.status === 'ok'
      ? { text: outcome.text, isError: false, structured: outcome.data, ...(options.dryRun ? { pendingWrite: true } : null) }
      : refusalAnswer(outcome);
  }

  const imports = IMPORTS.get(name);
  if (imports && options.importer) return runImport(sync, name, imports, args, now, options, options.importer);

  // Read fresh for each call. Another device may have written since the last one.
  const file = await sync.load();
  options.onLoad?.(file);
  const refusal = options.beforeCall?.(file);
  if (refusal) return { ...refusal, isError: true };

  const outcome = callTool(name, args, { file, now, latestDay: options.latestDay ?? latestDayOnEarth(now) });
  if (outcome.status !== 'ok') return refusalAnswer(outcome);
  if (!outcome.file) return { text: outcome.text, isError: false, structured: outcome.data };
  // Never reuse dry-run row ids. The actual write assigns its own.
  if (options.dryRun) return { text: `${outcome.text}\n(Row ids are assigned when it is written.)`, isError: false, structured: outcome.data, pendingWrite: true };

  const saved = await sync.save(outcome.file);
  return {
    text: options.savedNote ? `${outcome.text}\n${options.savedNote(saved.warning)}` : outcome.text,
    isError: false,
    structured: outcome.data,
  };
}
