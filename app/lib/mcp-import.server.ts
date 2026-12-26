// NOTHING HERE MAY LOG A FILE NAME, A URL, A VALUE OR EXTRACTED TEXT.
// Fetch only from the user's own folder. Never trust a declared MIME type or name.
import * as Sentry from '@sentry/react-router';
import { extractOrClassify, ExtractionStopError, isNetworkOrTimeoutError, reportExtractionStop } from './anthropic.server';
import { type McpClientLabel } from './mcp-clients.server';
import { type AccessPayload, chargeWrites, claimImport, connectionKey, importFiles, MAX_REPLACEMENTS, WRITE_COST } from './mcp-grants.server';
import { audienceFor, hash, sha256Hex } from './mcp-seal.server';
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

interface Unit { name: string; size?: number; fetch(): Promise<Uint8Array> }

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
  const macFields = (id: string, payload: unknown) => [id, sha256Hex(JSON.stringify(payload))];

  async function sweepStale(nowMs: number, signal: AbortSignal): Promise<void> {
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

  function count(route: McpImportRoute, phase: 'extract' | 'commit', files: number, fromNudge = false): void {
    void recordServerEvent('mcp_import', { route, phase, files: importFilesBucket(files), ...(fromNudge ? { fromNudge: true } : null) });
  }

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
      const units: Unit[] = [];
      const remaining: string[] = [];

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
      // Use the same rule as the nudge so `fileNames` matches the names it offered.
      const listing = listed
        .flatMap((entry) => { const name = importableFileName(entry.name); return name ? [{ ...entry, name }] : []; })
        .sort((a, b) => a.name.localeCompare(b.name));
      let chosen = listing;
      if (request.fileNames) {
        chosen = [];
        for (const wanted of request.fileNames) {
          const found = listing.find((entry) => entry.name === wanted);
          if (!found) {
            return { refusal: `“${cleanName(wanted)}” is not an importable file in the folder root. Nothing was read. The folder holds: ${listing.map((e) => e.name).join(', ') || 'no importable files'}.` };
          }
          if (!chosen.includes(found)) chosen.push(found);
        }
      }
      if (chosen.length === 0) return { refusal: IMPORT_REFUSALS.emptyFolder };
      for (const entry of chosen.slice(0, IMPORT_FILES_PER_CALL)) {
        // Use the listing's own ref, never a name an assistant supplied.
        units.push({ name: entry.name, size: entry.size, fetch: async () => new Uint8Array(await (await adapter.readDocument(entry.ref, signal)).arrayBuffer()) });
      }
      remaining.push(...chosen.slice(IMPORT_FILES_PER_CALL).map((entry) => entry.name));

      // ZIP members that timed out on a shortened model call after the first three calls,
      // with a full timeout left when the ZIP opened.
      const cutShort = new Set<string>();
      let modelCalls = 0;
      const extractOne = async (name: string, bytes: Uint8Array, mimeType: SniffedType, zipLeft = 0): Promise<ExtractedFile> => {
        const left = ioDeadline - Date.now();
        const timeoutMs = Math.min(EXTRACT_TIMEOUT_MS, left);
        if (left <= 0) return fail(name, 'skipped', 'time');
        const contentHash = documentKey(sha256Hex(bytes));
        const base = { name, contentHash, mimeType };
        if (isAlreadyImported(file, name, contentHash)) return { ...base, status: 'already_imported' };
        // A refusal by a later counter must refund earlier charges for a file the model never saw.
        const refundFile = () => { machineFiles.refund('machine', 1); importFiles.refund(connection, 1); };
        if (!importFiles.take(connection, 1)) return { ...base, status: 'failed', reason: 'quota' };
        if (!machineFiles.take('machine', 1)) { importFiles.refund(connection, 1); return { ...base, status: 'failed', reason: 'quota', sharedLimit: true }; }
        if (chargeWrites(connection, WRITE_COST.add)) { refundFile(); return { ...base, status: 'failed', reason: 'allowance' }; }
        const page = mimeType === 'application/pdf' ? { type: 'pdf' as const } : { type: 'image' as const, mimeType };
        // The extractor takes the pages.
        const pages: PageContent[] = [{ ...page, content: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64') }];
        const startedBefore = modelCalls++;
        try {
          // The connector files no letter text, so none is asked for.
          return { ...base, status: 'extracted', result: await extract(pages, { purpose: 'CONNECTOR', timeoutMs, httpAttempts: 1, documentMode: 'metadata' }) };
        } catch (error) {
          const reason = failureReason(error);
          if (reason === 'time') {
            refundFile();
            if (timeoutMs < EXTRACT_TIMEOUT_MS && startedBefore >= EXTRACT_CONCURRENCY && zipLeft >= EXTRACT_TIMEOUT_MS) cutShort.add(name);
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
      };

      const results: Array<ExtractedFile | ExtractedFile[]> = [];
      // Members left to inflate across all ZIPs in this call.
      const zipBudget = { left: MAX_IMPORT_FILES_PER_CALL };
      // Open ZIPs one at a time. Sharing the budget could cut both short
      // and reopen the same members on every retry.
      let zipTurn: Promise<unknown> = Promise.resolve();
      const queue: Array<() => Promise<void>> = units.map((unit, i) => async () => {
        if (signal.aborted) {
          remaining.push(unit.name);
          return;
        }
        const isZip = unit.name.toLowerCase().endsWith('.zip');
        if (unit.size !== undefined && unit.size > (isZip ? MAX_IMPORT_ZIP_BYTES : MAX_IMPORT_FILE_BYTES)) {
          results[i] = fail(unit.name, 'failed', 'too_large');
          return;
        }
        let bytes: Uint8Array;
        try {
          bytes = await unit.fetch();
        } catch (error) {
          // A refused token needs the route's reconnect hint.
          if (error instanceof StorageError && (error.status === 401 || error.status === 403)) throw error;
          results[i] = signal.aborted ? fail(unit.name, 'skipped', 'time') : fail(unit.name, 'failed', 'unreadable');
          return;
        }
        const mimeType = sniff(bytes);
        if (mimeType === 'application/zip') {
          if (bytes.length > MAX_IMPORT_ZIP_BYTES) {
            results[i] = fail(unit.name, 'failed', 'too_large');
            return;
          }
          const refused = zipRefusal(bytes);
          if (refused) {
            results[i] = fail(unit.name, 'failed', refused);
            return;
          }
          let opened: Awaited<ReturnType<typeof unzip>> | 'time' | 'spent';
          try {
            const turn = zipTurn.then(async (): Promise<typeof opened> => (signal.aborted ? 'time' : zipBudget.left <= 0 ? 'spent' : unzip(bytes, zipBudget)));
            zipTurn = turn.catch(() => undefined);
            opened = await turn;
          } catch {
            results[i] = fail(unit.name, 'failed', 'unreadable');
            return;
          }
          if (opened === 'time') {
            results[i] = fail(unit.name, 'skipped', 'time');
            return;
          }
          if (opened === 'spent') {
            results[i] = fail(unit.name, 'skipped', 'too_many');
            if (!remaining.includes(unit.name)) remaining.push(unit.name);
            return;
          }
          // Use the same `zip/member` name as the website for the same `sourceFileName`.
          const member = (path: string) => zipMemberName(unit.name, path);
          const inZip = (read: ExtractedFile): ExtractedFile => ({ ...read, zip: unit.name });
          const inside: ExtractedFile[] = new Array<ExtractedFile>(opened.entries.length);
          results[i] = inside;
          const zipLeft = ioDeadline - Date.now();
          opened.entries.forEach((entry, k) => queue.push(async () => { inside[k] = inZip(await extractOne(member(entry.name), entry.bytes, entry.mimeType, zipLeft)); }));
          startRunners();
          for (const skip of opened.skipped) inside.push(inZip(fail(member(skip.name), 'skipped', skip.reason)));
          for (const { reason, count } of opened.more) inside.push(inZip(fail(member(`(and ${count} more)`), 'skipped', reason)));
          if (opened.deferred && !remaining.includes(unit.name)) remaining.push(unit.name);
          return;
        }
        if (!mimeType) {
          results[i] = fail(unit.name, 'failed', 'unsupported');
          return;
        }
        if (bytes.length > MAX_IMPORT_FILE_BYTES) {
          results[i] = fail(unit.name, 'failed', 'too_large');
          return;
        }
        results[i] = await extractOne(unit.name, bytes, mimeType);
      });
      let running = 0;
      let thrown: { error: unknown } | undefined;
      const runners: Array<Promise<void>> = [];
      const startRunners = () => {
        for (let n = Math.min(EXTRACT_CONCURRENCY - running, queue.length); n > 0; n--) {
          running++;
          runners.push((async () => {
            try { while (!thrown && queue.length) await queue.shift()!(); } catch (error) { thrown ??= { error }; } finally { running--; }
          })());
        }
      };
      startRunners();
      for (let seen = 0; seen < runners.length;) {
        seen = runners.length;
        await Promise.allSettled(runners);
      }
      if (thrown) throw thrown.error;

      const files = results.flat();
      // A ZIP entry isn't in the folder root. Retry by the ZIP's own name.
      // Stop time-based retries when a named retry extracts no member.
      results.forEach((r, i) => {
        if (Array.isArray(r) && request.fileNames?.includes(units[i].name) && !r.some((f) => f.status === 'extracted')) return;
        for (const f of [r].flat()) {
          if (f.reason !== 'time' || (f.status !== 'skipped' && !cutShort.has(f.name))) continue;
          const name = Array.isArray(r) ? units[i].name : f.name;
          if (!remaining.includes(name)) remaining.push(name);
        }
      });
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
      await sweepStale(Date.parse(payload.createdAt), signal);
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
      const pending = body as Partial<PendingFile>;
      if (pending.v !== 2 || typeof pending.payload !== 'object' || pending.payload === null || !Number.isSafeInteger(pending.issued) || typeof pending.mac !== 'string') {
        return { refusal: PENDING_UNREADABLE };
      }
      // Only `stash` signs. The MAC binds the id and payload hash to the connection and client.
      // A file too deep to serialise was never ours.
      let fields: string[];
      try {
        fields = macFields(id, pending.payload);
      } catch {
        return { refusal: PENDING_UNREADABLE };
      }
      const opened = openStep('import', fields, conn, pending.mac, pending.issued as number, audience, Date.parse(now));
      if (opened.status === 'expired' || (opened.status === 'ok' && pending.payload.erase === undefined)) return { refusal: `That receipt has expired: a pending import waits ${RECEIPT_LIFETIME_SECONDS / 60} minutes. Nothing was written. Extract again and show the user the fresh candidates.` };
      if (opened.status !== 'ok') return { refusal: opened.status === 'early' ? earlyRefusal(opened.notBefore, Date.parse(now)) : RECEIPT_INVALID };
      const { erase, ...payload } = pending.payload;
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
