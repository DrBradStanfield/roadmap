// NOTHING HERE MAY LOG A FILE NAME, A URL, A VALUE OR EXTRACTED TEXT.
// Fetch only from the user's own folder. Never trust a declared MIME type or name.
import * as Sentry from '@sentry/react-router';
import { extractOrClassify, ExtractionStopError, isNetworkOrTimeoutError, reportExtractionStop } from './anthropic.server';
import { type McpClientLabel } from './mcp-clients.server';
import { type AccessPayload, chargeWrites, claimImport, connectionKey, importFiles, MAX_REPLACEMENTS, WRITE_COST } from './mcp-grants.server';
import { audienceFor, hash, type SealAudience, sha256Hex } from './mcp-seal.server';
import { earlyRefusal, openStep, signStep, UUID } from './mcp-step.server';
import { recordServerEvent } from './product-events.server';
import { machineFiles } from './rate-limiter';
import { deadlineSignal, StorageError, type StorageAdapter, type StoredFile } from '../../packages/health-core/src/adapter';
import { type ImportFileReason, IMPORT_REFUSALS } from '../../packages/health-core/src/import-hints';
import {
  type DocumentPromptMode,
  type PageContent,
  type UnifiedExtractionResult,
  zipMemberName,
} from '../../packages/health-core/src/lab-extraction';
import { type ImportRequest, MAX_FILE_NAME_LENGTH, MAX_IMPORT_FILES_PER_CALL, RECEIPT_LIFETIME_SECONDS } from '../../packages/health-core/src/mcp-tool-contract';
import {
  type ExtractedFile,
  type ImportBundle,
  type ImportFileStatus,
  type ImportPayload,
  type ImportRefusal,
  type ImportSurface,
  importableFileName,
  isAlreadyImported,
} from '../../packages/health-core/src/mcp-import';
import { eraseIdentityOf } from '../../packages/health-core/src/erase-identity';
import { RECORD_CHANGED_SINCE_ASKED } from '../../packages/health-core/src/erase';
import { documentKey } from '../../packages/health-core/src/document-rows';
import { oneLine } from '../../packages/health-core/src/plan';
import { importFilesBucket, type McpImportRoute } from '../../packages/health-core/src/product-events';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ZIP_BYTES, sniff, type SniffedType, unzip, zipRefusal } from './mcp-import-zip.server';

export { MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ZIP_BYTES, MAX_ZIP_ENTRIES, sniff, unzip, zipRefusal } from './mcp-import-zip.server';


// ChatGPT cuts a tool call off at 60 s, so 40 s leaves room for transport and the receipt.
export const MCP_IMPORT_BUDGET_MS = Number(process.env.MCP_IMPORT_BUDGET_MS || 40_000);
// Time kept back to slot, park the payload and answer.
const BUDGET_RESERVE_MS = 4_000;
export const IMPORT_FILES_PER_CALL = 5;
export const PENDING_FOLDER = 'imports';
// Sweep only after the receipt is certainly dead.
const PENDING_STALE_MS = 2 * RECEIPT_LIFETIME_SECONDS * 1000;
const EXTRACT_CONCURRENCY = 3;
const EXTRACT_TIMEOUT_MS = 20_000;

export type Extractor = (pages: PageContent[], opts: { purpose: 'CONNECTOR'; timeoutMs: number; httpAttempts: number; documentMode: DocumentPromptMode }) => Promise<UnifiedExtractionResult>;

// A label, never a path. A made-up name would dedup every nameless file against the first.
function cleanName(name: string): string {
  return oneLine(name).slice(0, MAX_FILE_NAME_LENGTH);
}


// Count only. No file name, path or error text.
function countCleanupFailure(): void {
  Sentry.captureMessage('mcp_import: pending file not deleted', { level: 'warning', tags: { feature: 'mcp_import' } });
}

// Never log the provider's message. It names the file.
function countParkFailure(error: unknown): false {
  const errorClass = error instanceof Error && ['StorageError', 'TimeoutError', 'AbortError'].includes(error.name) ? error.name : 'other';
  const httpStatus = error instanceof StorageError ? error.status : undefined;
  Sentry.captureMessage('mcp_import: candidates not parked', { level: 'warning', tags: { feature: 'mcp_import', errorClass, ...(httpStatus ? { httpStatus } : null) } });
  return false;
}

const pendingName = (id: string) => `${PENDING_FOLDER}/pending-${id}.json`;
// Sweep only pending files, never another file the user keeps in the folder.
const PENDING_NAME = /(^|\/)pending-[^/]+\.json$/;

// `issued` is in epoch seconds.
interface PendingFile {
  v: 2;
  payload: ImportPayload & { erase: string };
  issued: number;
  mac: string;
}

const RECEIPT_INVALID = 'That receipt is not valid for this connection. Nothing was written. Extract again and show the user the fresh candidates.';
const PENDING_UNREADABLE = 'The pending import is not readable. Nothing was written. Extract again.';

function driveRefusal(client: McpClientLabel): string {
  const why = 'This record lives in Google Drive, and the permission the connector holds cannot see files dropped into the folder. ';
  return client === 'chatgpt'
    ? why + 'Drag the file into this chat from a desktop browser instead, or upload it on the website, which reads the PDF in your browser. Nothing was read.'
    : why + 'Upload it on the website, which reads the PDF in your browser and files it into the same record. Nothing was read.';
}

function failureReason(error: unknown): ImportFileReason {
  if (isNetworkOrTimeoutError(error)) return 'time';
  if (error instanceof Error && /status 413\b/.test(error.message)) return 'too_large';
  if (error instanceof ExtractionStopError) return error.code;
  return 'unreadable';
}

function fail(name: string, status: ImportFileStatus, reason: string): ExtractedFile {
  return { name, status, reason };
}

const macFields = (id: string, payload: unknown) => [id, sha256Hex(JSON.stringify(payload))];

function count(route: McpImportRoute, phase: 'extract' | 'commit', files: number, fromNudge = false): void {
  void recordServerEvent('mcp_import', { route, phase, files: importFilesBucket(files), ...(fromNudge ? { fromNudge: true } : null) });
}

async function sweepStale(adapter: StorageAdapter, nowMs: number, signal: AbortSignal): Promise<void> {
  if (!adapter.list || !adapter.remove) return;
  try {
    for (const stale of await adapter.list(PENDING_FOLDER, signal)) {
      if (!PENDING_NAME.test(stale.name)) continue;
      const at = Date.parse(stale.modified);
      if (Number.isFinite(at) && nowMs - at > PENDING_STALE_MS) await adapter.remove(stale.name, signal);
    }
  } catch {
    countCleanupFailure();
  }
}

// Only `stash` signs. The MAC binds the id and payload hash to the connection and client.
function verifiedPayload(body: unknown, id: string, conn: string, audience: SealAudience, nowMs: number): PendingFile['payload'] | ImportRefusal {
  const pending = body as Partial<PendingFile>;
  if (pending.v !== 2 || typeof pending.payload !== 'object' || pending.payload === null || !Number.isSafeInteger(pending.issued) || typeof pending.mac !== 'string') {
    return { refusal: PENDING_UNREADABLE };
  }
  // A file too deep to serialise was never ours.
  let fields: string[];
  try {
    fields = macFields(id, pending.payload);
  } catch {
    return { refusal: PENDING_UNREADABLE };
  }
  const opened = openStep('import', fields, conn, pending.mac, pending.issued as number, audience, nowMs);
  if (opened.status === 'expired' || (opened.status === 'ok' && pending.payload.erase === undefined)) return { refusal: `That receipt has expired: a pending import waits ${RECEIPT_LIFETIME_SECONDS / 60} minutes. Nothing was written. Extract again and show the user the fresh candidates.` };
  if (opened.status !== 'ok') return { refusal: opened.status === 'early' ? earlyRefusal(opened.notBefore, nowMs) : RECEIPT_INVALID };
  return pending.payload;
}

function chooseFiles(listed: StoredFile[], fileNames: string[] | undefined): StoredFile[] | ImportRefusal {
  // Use the same rule as the nudge so `fileNames` matches the names it offered.
  const listing = listed
    .flatMap((entry) => { const name = importableFileName(entry.name); return name ? [{ ...entry, name }] : []; })
    .sort((a, b) => a.name.localeCompare(b.name));
  const chosen = fileNames ? [] : listing;
  for (const wanted of fileNames ?? []) {
    const found = listing.find((entry) => entry.name === wanted);
    if (!found) {
      return { refusal: `“${cleanName(wanted)}” is not an importable file in the folder root. Nothing was read. The folder holds: ${listing.map((e) => e.name).join(', ') || 'no importable files'}.` };
    }
    if (!chosen.includes(found)) chosen.push(found);
  }
  return chosen.length ? chosen : { refusal: IMPORT_REFUSALS.emptyFolder };
}

type AddJobs = (jobs: Job[]) => void;
type Job = (addJobs: AddJobs) => Promise<void>;

// The first error stops the queue. It is thrown once the jobs in flight are done.
async function runJobs(first: Job[]): Promise<void> {
  const queue: Job[] = [];
  const runners: Array<Promise<void>> = [];
  let running = 0;
  let thrown: { error: unknown } | undefined;
  const run = async () => {
    try { while (!thrown && queue.length) await queue.shift()!(addJobs); } catch (error) { thrown ??= { error }; } finally { running--; }
  };
  const addJobs: AddJobs = (jobs) => {
    queue.push(...jobs);
    for (let n = Math.min(EXTRACT_CONCURRENCY - running, queue.length); n > 0; n--) {
      running++;
      runners.push(run());
    }
  };
  addJobs(first);
  for (let seen = 0; seen < runners.length;) {
    seen = runners.length;
    await Promise.allSettled(runners);
  }
  if (thrown) throw thrown.error;
}

// What the files of one extract share while they are read side by side.
interface Reading {
  file: RoadmapFile;
  adapter: StorageAdapter;
  connection: string;
  extract: Extractor;
  ioDeadline: number;
  signal: AbortSignal;
  modelCalls: number;
  // ZIP members that timed out on a shortened model call after the first three calls,
  // with a full timeout left when the ZIP opened.
  cutShort: Set<string>;
  // Members left to inflate across all ZIPs in this call.
  zipBudget: { left: number };
  zipTurn: Promise<unknown>;
  remaining: string[];
}

function askAgain({ remaining }: Reading, name: string): void {
  if (!remaining.includes(name)) remaining.push(name);
}

function refundFile(connection: string): void {
  machineFiles.refund('machine', 1);
  importFiles.refund(connection, 1);
}

// A refusal by a later counter must refund earlier charges for a file the model never saw.
function chargeFile(connection: string): Pick<ExtractedFile, 'reason' | 'sharedLimit'> | null {
  if (!importFiles.take(connection, 1)) return { reason: 'quota' };
  if (!machineFiles.take('machine', 1)) { importFiles.refund(connection, 1); return { reason: 'quota', sharedLimit: true }; }
  if (chargeWrites(connection, WRITE_COST.add)) { refundFile(connection); return { reason: 'allowance' }; }
  return null;
}

async function readFile(name: string, bytes: Uint8Array, mimeType: SniffedType, reading: Reading, zipLeft = 0): Promise<ExtractedFile> {
  const left = reading.ioDeadline - Date.now();
  const timeoutMs = Math.min(EXTRACT_TIMEOUT_MS, left);
  if (left <= 0) return fail(name, 'skipped', 'time');
  const contentHash = documentKey(sha256Hex(bytes));
  const base = { name, contentHash, mimeType };
  if (isAlreadyImported(reading.file, name, contentHash)) return { ...base, status: 'already_imported' };
  const refused = chargeFile(reading.connection);
  if (refused) return { ...base, status: 'failed', ...refused };
  const page = mimeType === 'application/pdf' ? { type: 'pdf' as const } : { type: 'image' as const, mimeType };
  // The extractor takes the pages.
  const pages: PageContent[] = [{ ...page, content: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64') }];
  const startedBefore = reading.modelCalls++;
  try {
    // The connector files no letter text, so none is asked for.
    return { ...base, status: 'extracted', result: await reading.extract(pages, { purpose: 'CONNECTOR', timeoutMs, httpAttempts: 1, documentMode: 'metadata' }) };
  } catch (error) {
    const reason = failureReason(error);
    if (reason === 'time') {
      refundFile(reading.connection);
      if (timeoutMs < EXTRACT_TIMEOUT_MS && startedBefore >= EXTRACT_CONCURRENCY && zipLeft >= EXTRACT_TIMEOUT_MS) reading.cutShort.add(name);
    } else if (error instanceof ExtractionStopError) {
      reportExtractionStop(error.code, error.refusalCategory, 'connector');
    } else if (reason === 'unreadable') {
      // Log only the error class and file kind. A parse error's message quotes document text.
      const scrubbed = new Error('import_documents: extraction failed');
      scrubbed.name = error instanceof Error ? error.name : 'unknown';
      Sentry.captureException(scrubbed, { tags: { feature: 'mcp_import', errorName: scrubbed.name }, extra: { kind: mimeType } });
    }
    return { ...base, status: 'failed', reason };
  }
}

type OpenedZip = Awaited<ReturnType<typeof unzip>> | 'time' | 'too_many';

// Open ZIPs one at a time. Sharing the budget could cut both short
// and reopen the same members on every retry.
function openZip(bytes: Uint8Array, reading: Reading): Promise<OpenedZip> {
  const turn = reading.zipTurn.then(async (): Promise<OpenedZip> => (reading.signal.aborted ? 'time' : reading.zipBudget.left <= 0 ? 'too_many' : unzip(bytes, reading.zipBudget)));
  reading.zipTurn = turn.catch(() => undefined);
  return turn;
}

// Members join the queue. Their rows come first, in the archive's order.
function readMembers(zip: string, opened: OpenedZip, reading: Reading, addJobs: AddJobs): ExtractedFile | ExtractedFile[] {
  if (typeof opened === 'string') {
    if (opened === 'too_many') askAgain(reading, zip);
    return fail(zip, 'skipped', opened);
  }
  const zipLeft = reading.ioDeadline - Date.now();
  // Use the same `zip/member` name as the website for the same `sourceFileName`.
  const member = (path: string) => zipMemberName(zip, path);
  const skipped = (path: string, reason: string): ExtractedFile => ({ ...fail(member(path), 'skipped', reason), zip });
  const rows = new Array<ExtractedFile>(opened.entries.length);
  addJobs(opened.entries.map((entry, k) => async () => { rows[k] = { ...await readFile(member(entry.name), entry.bytes, entry.mimeType, reading, zipLeft), zip }; }));
  for (const { name, reason } of opened.skipped) rows.push(skipped(name, reason));
  for (const { reason, count } of opened.more) rows.push(skipped(`(and ${count} more)`, reason));
  if (opened.deferred) askAgain(reading, zip);
  return rows;
}

async function download({ adapter, signal }: Reading, ref: string): Promise<Uint8Array> {
  return new Uint8Array(await (await adapter.readDocument(ref, signal)).arrayBuffer());
}

// An opened ZIP answers with a list, one row per member. The answer goes to a callback because
// a returned one arrives a turn later, after another file may have taken the next place.
async function readUnit({ name, ref, size }: StoredFile, reading: Reading, addJobs: AddJobs, answer: (read: ExtractedFile | ExtractedFile[]) => void): Promise<void> {
  if (reading.signal.aborted) {
    reading.remaining.push(name);
    return answer([]);
  }
  const isZip = name.toLowerCase().endsWith('.zip');
  if (size > (isZip ? MAX_IMPORT_ZIP_BYTES : MAX_IMPORT_FILE_BYTES)) return answer(fail(name, 'failed', 'too_large'));
  let bytes: Uint8Array;
  try {
    // Use the listing's own ref, never a name an assistant supplied.
    bytes = await download(reading, ref);
  } catch (error) {
    // A refused token needs the route's reconnect hint.
    if (error instanceof StorageError && (error.status === 401 || error.status === 403)) throw error;
    return answer(reading.signal.aborted ? fail(name, 'skipped', 'time') : fail(name, 'failed', 'unreadable'));
  }
  const mimeType = sniff(bytes);
  if (!mimeType) return answer(fail(name, 'failed', 'unsupported'));
  if (mimeType !== 'application/zip') {
    return answer(bytes.length > MAX_IMPORT_FILE_BYTES ? fail(name, 'failed', 'too_large') : await readFile(name, bytes, mimeType, reading));
  }
  const refused = bytes.length > MAX_IMPORT_ZIP_BYTES ? 'too_large' : zipRefusal(bytes);
  if (refused) return answer(fail(name, 'failed', refused));
  let opened: OpenedZip;
  try {
    opened = await openZip(bytes, reading);
  } catch {
    return answer(fail(name, 'failed', 'unreadable'));
  }
  answer(readMembers(name, opened, reading, addJobs));
}

// Stop time-based retries when a named retry extracts no member.
function cutByTime(read: ExtractedFile | ExtractedFile[], named: boolean, cutShort: ReadonlySet<string>): boolean {
  if (Array.isArray(read) && named && !read.some((f) => f.status === 'extracted')) return false;
  return [read].flat().some((f) => f.reason === 'time' && (f.status === 'skipped' || cutShort.has(f.name)));
}

export interface HostedImporterOptions {
  token: AccessPayload;
  adapter: StorageAdapter;
  client: McpClientLabel;
  maxCorrectionAgeDays: number;
  // Server-side wiring only, never from a request.
  extract?: Extractor;
  // Read at signing so a slow extract cannot use up the pause.
  clock: () => number;
}
export type HostedWiring = Pick<HostedImporterOptions, 'extract'>;

export function hostedImporter(options: HostedImporterOptions): ImportSurface & { released?: boolean; claimFailure?: 'confirm-spent' | 'confirm-unavailable' } {
  const { token, adapter, client, clock, extract = extractOrClassify } = options;
  const connection = connectionKey(token);
  const audience = audienceFor(token.clientId);
  const conn = hash(connection);

  return {
    maxCorrectionAgeDays: options.maxCorrectionAgeDays,
    client,
    budgetMs: MCP_IMPORT_BUDGET_MS,
    async claim(payload, replacements) {
      if (replacements > MAX_REPLACEMENTS) {
        return `This commit replaces ${replacements} values, and one commit can replace at most ${MAX_REPLACEMENTS}, so waiting will not help. Nothing was written. ` +
          `Ask the user which to replace first, then commit again with the same receipt and at most ${MAX_REPLACEMENTS} ids in replace; fewer may fit if this connection has read files or made other changes this hour. ` +
          'The rest can wait until the allowance comes back: send those lines again with file_results then, without sha256, under a different file name (adding only (2) is not enough), and put the new ids it returns in replace. ' +
          'Do not use correct_value for them: it cannot save a limit such as < 3, and a number without its unit can be saved wrong. The user can also correct an exact number in the app now.';
      }
      const claim = await claimImport(payload.id, conn, RECEIPT_LIFETIME_SECONDS * 1000);
      if (typeof claim === 'function') {
        const refusal = chargeWrites(connection, WRITE_COST.add + WRITE_COST.correct * replacements);
        if (refusal) { await claim(); return refusal; }
        count(payload.route, 'commit', new Set([...payload.candidates, ...payload.documents].map((c) => c.sourceFileName)).size);
        return async () => (this.released = await claim());
      }
      this.claimFailure = claim === 'spent' ? 'confirm-spent' : 'confirm-unavailable';
      if (claim === 'spent') return 'That receipt has already been used. Nothing was written. Extract again if the user still wants it.';
      return 'The confirm could not be checked just now, so nothing was written. Extract again and show the user the fresh candidates.';
    },

    async extract(request: ImportRequest, file: RoadmapFile, deadline: number): Promise<ImportBundle | ImportRefusal> {
      const ioDeadline = deadline - BUDGET_RESERVE_MS;
      const signal = deadlineSignal(ioDeadline);
      if (token.provider === 'google' || !adapter.list) {
        count('drive_refused', 'extract', 0);
        return { refusal: driveRefusal(client) };
      }
      let listed: StoredFile[];
      try {
        listed = await adapter.list('', signal);
      } catch (error) {
        if (!signal.aborted) throw error;
        return { refusal: 'The folder did not list in time, so nothing was read. Try once more.' };
      }
      const chosen = chooseFiles(listed, request.fileNames);
      if ('refusal' in chosen) return chosen;
      const units = chosen.slice(0, IMPORT_FILES_PER_CALL);
      const remaining = chosen.slice(IMPORT_FILES_PER_CALL).map((entry) => entry.name);
      const reading: Reading = {
        file, adapter, connection, extract, ioDeadline, signal, remaining,
        modelCalls: 0, cutShort: new Set(), zipBudget: { left: MAX_IMPORT_FILES_PER_CALL }, zipTurn: Promise.resolve(),
      };
      const results: Array<ExtractedFile | ExtractedFile[]> = [];
      await runJobs(units.map((unit, i) => (addJobs) => readUnit(unit, reading, addJobs, (read) => { results[i] = read; })));
      // A ZIP entry isn't in the folder root. Retry by the ZIP's own name.
      units.forEach(({ name }, i) => {
        if (cutByTime(results[i], !!request.fileNames?.includes(name), reading.cutShort)) askAgain(reading, name);
      });
      const files = results.flat();
      count('dropbox', 'extract', files.filter((f) => f.contentHash).length, request.fromNudge === true);
      return { route: 'dropbox', files, remaining };
    },

    async stash(prepared, deadline, file) {
      const payload = { ...prepared, erase: eraseIdentityOf(file) };
      if (payload.route === 'assistant') count('assistant', 'extract', 1);
      const signal = deadlineSignal(deadline);
      // Sweep in `stash` because assistant and Drive imports never call `extract`.
      const { mac, issued, notBefore } = signStep('import', macFields(payload.id, payload), conn, audience, clock());
      const pending: PendingFile = { v: 2, payload, issued, mac };
      // Park first, sweep after. Deletes racing the write can trigger a Dropbox 429.
      const parked = await adapter.write(pendingName(payload.id), pending, null, signal).then(() => true, countParkFailure);
      if (!parked) {
        return { refusal: 'The candidates could not be parked in the user’s folder, so there is nothing to commit. Try the import again.' };
      }
      await sweepStale(adapter, Date.parse(payload.createdAt), signal);
      return { receipt: payload.id, receiptFrom: notBefore, expiresAt: new Date((issued + RECEIPT_LIFETIME_SECONDS) * 1000).toISOString() };
    },

    async open(commit, file, now, deadline) {
      // A forged receipt must cost nothing and delete nothing.
      // Check approval for presence only. Never store or log the user's words.
      if (!commit.approval?.trim()) {
        return { refusal: 'If the user has not yet answered in their own words, show them the candidates and end your turn. Otherwise commit again with the same receipt and approval set to the user’s own words approving these candidates, quoted from their message. Nothing was written.' };
      }
      // Only a lowercase UUID may form a path.
      const id = commit.receipt;
      if (!UUID.test(id)) return { refusal: RECEIPT_INVALID };
      const signal = deadlineSignal(deadline);
      let body: unknown;
      try {
        ({ body } = await adapter.read(pendingName(id), signal));
      } catch (error) {
        if (!signal.aborted) throw error;
        return { refusal: 'The pending import did not read in time. Nothing was written. Try the commit once more.' };
      }
      if (body == null) {
        return { refusal: 'That receipt names no pending import: it was committed, discarded or mistyped. Nothing was written. Extract again if the user still wants it.' };
      }
      const verified = verifiedPayload(body, id, conn, audience, Date.parse(now));
      if ('refusal' in verified) return verified;
      const { erase, ...payload } = verified;
      if (erase !== eraseIdentityOf(file)) return { reason: 'value-changed', refusal: RECORD_CHANGED_SINCE_ASKED + ' Extract again and show the user the fresh candidates.' };
      // Invented ids must not spend the hourly allowance.
      const ids = new Set(payload.candidates.map((c) => c.id));
      const unknown = [...commit.accept, ...commit.replace].find((id) => !ids.has(id));
      if (unknown !== undefined) return { refusal: `${oneLine(unknown)} is not a candidate in this receipt. Nothing was written.` };
      return payload;
    },

    async discard(payload: ImportPayload, deadline: number): Promise<void> {
      try {
        await adapter.remove?.(pendingName(payload.id), deadlineSignal(deadline));
      } catch {
        countCleanupFailure();
      }
    },
  };
}
