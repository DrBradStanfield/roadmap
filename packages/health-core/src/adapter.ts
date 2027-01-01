/**
 * Adapters must access only the app's Health Roadmap folder or repository.
 * Never touch other cloud data. The widget accesses storage through SyncManager.
 * Treat named files as opaque JSON. DocumentSpec owns migration, merge and validation.
 */
import { TRANSFER_DEADLINE_MS, timeoutDeadline } from './transfer-deadline';

export const APPLE_HEALTH_FILE_NAME = 'apple-health.json';
export const ROADMAP_FILE_NAME = 'health-roadmap.json';

export type StorageBackendId =
  | 'google-drive'
  | 'dropbox'
  | 'github'
  | 'self-host'
  | 'file' // one local file on disk, edited by the CLI and the stdio MCP server
  | 'local' // Single-device guest storage in localStorage.
  | 'memory'; // test/demo only

/** On a version conflict, SyncManager must read, merge and retry. */
export class ConflictError extends Error {
  constructor(message = 'Remote file changed since last read') {
    super(message);
    this.name = 'ConflictError';
  }
}

/** Verification found rows missing after a successful write. A concurrent writer
 * overwrote them. Drive lacks conditional writes, so verification must catch
 * this conflict. Distinguish it from a refusal because the write landed. */
export class LostUpdateError extends ConflictError {
  constructor(message: string) {
    super(message);
    this.name = 'LostUpdateError';
  }
}

/**
 * describeStorageFailure shows hint as the next action on the second line.
 * Use the provider's HTTP status and reason without parsing message text.
 * A revoked grant requires sign-in. Never retry reconnect failures (US-09 AC30).
 * Rate limits can pass and are retried, including some 403s. Override the default forbidden reason.
 * Log-off can stop device writes. Do not report writes-stopped (US-09 AC2c).
 *
 * Set outcome at the failure site. Never infer it from error names, text or
 * status alone (US-10 AC16, AC17). A refusal guarantees nothing was stored.
 * A sent write may have landed. Reserve no-answer for calls that sent no write.
 */
export type StorageFailureReason = 'storage-full' | 'not-found' | 'reconnect' | 'auth' | 'forbidden' | 'rate-limited' | 'writes-stopped';
export type StorageOutcome = 'refused' | 'may-have-landed' | 'no-answer';

/**
 * Apply these statuses only to the upload itself or a call that sent no write.
 * A failed Drive verification after upload must still report may-have-landed.
 * 400 rejects malformed requests. 401 and 403 reject credentials or access.
 * GitHub also refuses unprocessed requests with 403 for secondary rate limits.
 * 404 means a missing target. Dropbox uses 409 for every UploadError, GitHub
 * for SHA conflicts and WebDAV for missing parent collections.
 * 412 fails a WebDAV precondition. 413 rejects an oversized body.
 * GitHub uses 422 for SHA mismatches or creation over an existing file.
 *
 * A proxy can return 408 after forwarding the body. No provider guarantee here
 * rules out a write on 429. A 5xx, including 507, can follow partial processing
 * or a gateway timeout. Treat all these uploads as possibly stored.
 * Google Drive has its own rules for its record's PATCH (drive-rest-record.ts).
 */
const REFUSED_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 409, 412, 413, 422]);

export function answerOutcome(status: number, upload = false): StorageOutcome {
  return REFUSED_STATUSES.has(status) ? 'refused' : upload ? 'may-have-landed' : 'no-answer';
}

export class StorageError extends Error {
  readonly reason: StorageFailureReason | undefined;
  readonly outcome: StorageOutcome;
  /** Show the hint unchanged. It describes the earlier successful write (US-31 AC8a). */
  earlierLanded?: true;
  /** SyncManager marks write failures after the same save's read succeeded. */
  afterRead?: true;
  constructor(message: string, readonly hint: string | undefined, readonly cause: unknown, readonly status: number | undefined, reason: StorageFailureReason | undefined, outcome: StorageOutcome) {
    super(message);
    this.name = 'StorageError';
    this.reason = reason ?? (status === 401 ? 'auth' : status === 403 ? 'forbidden' : undefined);
    this.outcome = outcome;
  }
}

/** Use only these status tags. Never include the response body (US-09 AC6c). */
export const HTTP_STATUS_TAGS = ['401', '403', '404', '409', '429', '4xx', '5xx', 'none'];
export function httpStatusTag(error: unknown): string {
  const status = error instanceof StorageError ? error.status : undefined;
  return status === undefined ? 'none'
    : HTTP_STATUS_TAGS.includes(String(status)) ? String(status)
    : status >= 400 && status < 500 ? '4xx'
    : status >= 500 && status < 600 ? '5xx'
    : 'none';
}

/** Retry Dropbox folder locks or excessive requests after retryAfterMs milliseconds
 * (zero if unspecified). A 409 refused the upload. A 429 may have landed (US-14 AC5). */
export class BusyError extends StorageError {
  constructor(message: string, readonly retryAfterMs: number, status: number) {
    super(message, undefined, undefined, status, undefined, answerOutcome(status, true));
    this.name = 'BusyError';
  }
}

/** Check the name because the web upload bundle has its own BusyError class. */
export function busyWait(error: unknown): number | null {
  const wait = error instanceof Error && error.name === 'BusyError' ? (error as Partial<BusyError>).retryAfterMs : undefined;
  return typeof wait === 'number' ? wait : null;
}

/** Share recovery wording with describeStorageFailure so user instructions stay consistent. */
export const UNREACHABLE_HINT = 'Try once more; if it keeps failing, check that the record is reachable.';
/** An unanswered write may still have landed (US-09 AC13d). */
export const LANDED_HINT = 'The change may have landed. Read the record again before trying it a second time.';
function unansweredHint(mayHaveWritten?: boolean): string {
  return mayHaveWritten ? LANDED_HINT : UNREACHABLE_HINT;
}

/** Network failures surface as bare TypeErrors. Normalize them here so callers
 * never mistake application bugs for outages the user can fix. All REST adapters
 * must use this path with the provider's display name. */
export async function fetchOrFail(
  provider: string,
  url: string | URL,
  init?: Omit<RequestInit, 'signal'> & { signal?: AbortSignal | null | undefined; timeoutMs?: number | undefined; mayHaveWritten?: boolean },
): Promise<Response> {
  // A silent socket can stall a save or hosted call until the platform kills it.
  // Preserve caller cancellation. The widget ships untranspiled to Safari 14/15,
  // which lack AbortSignal.timeout, and 16 through 17.3, which lack AbortSignal.any.
  // Unguarded calls would break every read and save. Use a timer without timeout
  // and let a supplied caller signal stand alone without any (US-09 AC13g).
  const { timeoutMs, mayHaveWritten, signal: callerSignal, ...rest } = init ?? {};
  const timeout = timeoutDeadline(timeoutMs ?? TRANSFER_DEADLINE_MS.call);
  const signal = callerSignal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([callerSignal, timeout.signal])
    : callerSignal ?? timeout.signal;
  try {
    // A mid-download disconnect rejects the body read after fetch resolves.
    // Keep both inside the try. Avoid browser coercion to ResponseInit and
    // preserve null bodies for 204 and 304.
    const res = await fetch(url, { ...rest, signal });
    const bytes = await res.arrayBuffer();
    return new Response(bytes.byteLength ? bytes : null, { status: res.status, statusText: res.statusText, headers: res.headers });
  } catch (error) {
    throw new StorageError(`${provider} did not answer`, unansweredHint(mayHaveWritten), error, undefined, undefined, mayHaveWritten ? 'may-have-landed' : 'no-answer');
  } finally {
    timeout.clear();
  }
}

/** Abort only this caller's wait. Other callers share Drive's cached folder lookup,
 * which runs under its own request limits (US-09 AC53). */
export function untilAborted<T>(provider: string, work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new StorageError(`${provider} did not answer`, UNREACHABLE_HINT, signal.reason, undefined, undefined, 'no-answer'));
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

/** Invalid JSON on a 2xx must reach the caller's missing id, version or rev check. */
export async function jsonBody<T>(res: Response): Promise<T> {
  return (await res.json().catch(() => ({}))) as T;
}

/**
 * Return parsed JSON without normalization. SyncManager migrates defaults and checks
 * schema versions. Keep the file's change token opaque (Dropbox rev, GitHub SHA,
 * WebDAV ETag or localStorage counter).
 */
export interface ReadResult {
  body: unknown;
  version: string | null;
}

/** Only the erase save sets everyCopy. Never infer it. Write the erase to every
 * readable duplicate on providers such as Drive (US-10 AC4a). */
export interface WriteOptions { everyCopy?: boolean }

export interface WriteResult {
  version: string;
  /** The uploaded body when the adapter changed it before writing (US-10 AC24). */
  written?: object;
  /** User-facing warning after a successful write. */
  warning?: string;
}

/** REST adapters must refuse document writes and Drive document reads without
 * explicit opt-in. The hosted MCP server must never opt in. */
export interface DocumentAccess {
  documents?: 'write';
}

/** Pass ref to readDocument. Use a provider id when available. Never build paths from listed names. */
export interface StoredFile {
  name: string;
  ref: string;
  size: number;
  /** ISO 8601, or '' when the provider does not say. */
  modified: string;
}

export interface StorageAdapter {
  readonly id: StorageBackendId;
  readonly label: string;

  /**
   * Missing files return {body:null, version:null}.
   * Across methods, signal carries a caller deadline such as the hosted import's
   * 40 seconds (US-35 AC5). REST adapters must abort fetch. Local adapters must
   * refuse to start after cancellation. Otherwise use the adapter's own deadline.
   */
  read(fileName: string, signal?: AbortSignal): Promise<ReadResult>;

  /**
   * @param expectedVersion the `version` from the read this write is based on,
   *   or null for a first-ever create. Throws ConflictError if the remote moved.
   */
  write(fileName: string, body: object, expectedVersion: string | null, signal?: AbortSignal, options?: WriteOptions): Promise<WriteResult>;

  /** contentHash is the document row's. Drive needs it to find the file by name (US-10 AC4e); path stores ignore it. */
  readDocument(ref: string, signal?: AbortSignal, contentHash?: string | null): Promise<Blob>;

  /** Write the blob before its documents[] reference. The JSON write commits
   * the change atomically, so orphaned blobs are harmless. */
  writeDocument(ref: string, bytes: Blob): Promise<void>;

  /**
   * Connector imports list direct children ('' for root) and remove
   * imports/pending-<id>.json on commit (US-35). Never remove records or
   * documents here. Bump eraseEpoch for records and tombstone documents.
   * Stop paging at limit. Providers without pages may ignore it (US-37 AC1).
   */
  list?(folder: string, signal?: AbortSignal, limit?: number): Promise<StoredFile[]>;
  remove?(fileName: string, signal?: AbortSignal): Promise<void>;

  /**
   * onChange signals a possible change only (US-34). Re-read normally.
   * False signals cost one read. Focus or visibility catches missed signals.
   * Handle errors and backoff internally. Never reject. Only abort ends the
   * loop and must stop every request. Omit watch to use slow polling.
   * The localStorage storage event reaches only other same-origin tabs (US-34 AC6).
   */
  watch?(fileName: string, onChange: () => void, signal: AbortSignal): void;
}

/** Browser adapters keep sign-in on device. Engine adapters receive a token or path (US-09 AC74). */
export interface SignInAdapter extends StorageAdapter {
  /** Establish folder/repo-scoped access (OAuth/PKCE or a pasted token). */
  connect(): Promise<void>;
  /** A stored sign-in exists. */
  isConnected(): boolean;
  /** Remove local credentials only. Never touch the cloud file. */
  disconnect(): Promise<void>;
}

/** Abort resolves the wait. Watch loops must recheck signal.aborted before continuing. */
export function sleepUntilAborted(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

/** A fresh cursor starts now and misses changes during an outage.
 * Request one catch-up read after recovery (US-34 AC1a). */
export function catchUpAfterFailure(retryMs: number, signal: AbortSignal, onChange: () => void): void {
  if (retryMs > 0 && !signal.aborted) onChange();
}

/**
 * Deadline in epoch milliseconds. Expired deadlines must prevent requests from
 * starting. Match AbortSignal.timeout's TimeoutError. Use a global timer so fake
 * clocks work and unref it so the process can exit.
 */
export function deadlineSignal(deadline: number): AbortSignal {
  const controller = new AbortController();
  const reason = new DOMException('The deadline has passed', 'TimeoutError');
  const left = deadline - Date.now();
  if (left <= 0) controller.abort(reason);
  else (setTimeout(() => controller.abort(reason), left) as { unref?(): void }).unref?.();
  return controller.signal;
}
