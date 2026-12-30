// Access only the app's Health Roadmap folder or repository. DocumentSpec handles the JSON.
import { TRANSFER_DEADLINE_MS, timeoutDeadline } from './transfer-deadline';

export const APPLE_HEALTH_FILE_NAME = 'apple-health.json';
export const ROADMAP_FILE_NAME = 'health-roadmap.json';

export type StorageBackendId =
  | 'google-drive'
  | 'dropbox'
  | 'github'
  | 'self-host'
  | 'file' // Shared by the CLI and stdio MCP server.
  | 'local'
  | 'memory'; // test/demo only

/** On a version conflict, SyncManager must read, merge and retry. */
export class ConflictError extends Error {
  constructor(message = 'Remote file changed since last read') {
    super(message);
    this.name = 'ConflictError';
  }
}

// Drive lacks conditional writes. Verification can catch a concurrent overwrite after a successful save.
export class LostUpdateError extends ConflictError {
  constructor(message: string) {
    super(message);
    this.name = 'LostUpdateError';
  }
}

/**
 * Use provider status and reason for recovery. Revoked grants need sign-in, but some 403s are temporary
 * rate limits. Log-off can stop device writes without a reportable error.
 * Set outcome at the failure site. Only a guaranteed rejection counts as refused. Reserve no-answer for
 * calls that sent no write.
 */
export type StorageFailureReason = 'storage-full' | 'not-found' | 'reconnect' | 'auth' | 'forbidden' | 'rate-limited' | 'writes-stopped';
export type StorageOutcome = 'refused' | 'may-have-landed' | 'no-answer';

/**
 * These statuses establish refusal only on the upload itself. Failed Drive verification still means the
 * upload may have landed.
 * GitHub can refuse rate-limited requests with 403 and SHA conflicts with 409 or 422. Dropbox uses 409 for
 * UploadError and WebDAV for missing parents.
 * A proxy can forward the body before a 408. Neither 429 nor 5xx (including 507) rules out a write. Drive
 * record PATCH has separate rules in drive-rest-record.ts.
 */
const REFUSED_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 409, 412, 413, 422]);

export function answerOutcome(status: number, upload = false): StorageOutcome {
  return REFUSED_STATUSES.has(status) ? 'refused' : upload ? 'may-have-landed' : 'no-answer';
}

export class StorageError extends Error {
  readonly reason?: StorageFailureReason;
  readonly outcome: StorageOutcome;
  /** Show the hint unchanged. It describes the earlier successful write. */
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

/** Use only these status tags. Never include the response body. */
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
 * (zero if unspecified). A 409 refused the upload. A 429 may have landed. */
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

export const UNREACHABLE_HINT = 'Try once more; if it keeps failing, check that the record is reachable.';
/** An unanswered write may still have landed. */
export const LANDED_HINT = 'The change may have landed. Read the record again before trying it a second time.';
function unansweredHint(mayHaveWritten?: boolean): string {
  return mayHaveWritten ? LANDED_HINT : UNREACHABLE_HINT;
}

// Fetch rejects network failures with a bare TypeError. Wrap it here to distinguish outages from app bugs.
export async function fetchOrFail(
  provider: string,
  url: string | URL,
  init?: RequestInit & { timeoutMs?: number; mayHaveWritten?: boolean },
): Promise<Response> {
  // Safari 14/15 lack AbortSignal.timeout and versions through 17.3 lack AbortSignal.any.
  // Preserve caller cancellation on browsers that cannot combine signals.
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
 * which runs under its own request limits. */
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
 * readable duplicate on providers such as Drive. */
export interface WriteOptions { everyCopy?: boolean }

export interface WriteResult {
  version: string;
  /** The uploaded body when the adapter changed it before writing. */
  written?: object;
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
   * Missing files return {body:null, version:null}. A caller deadline overrides the adapter's. Abort REST
   * requests and never start local work after cancellation.
   */
  read(fileName: string, signal?: AbortSignal): Promise<ReadResult>;

  /**
   * @param expectedVersion the `version` from the read this write is based on,
   *   or null for a first-ever create. Throws ConflictError if the remote moved.
   */
  write(fileName: string, body: object, expectedVersion: string | null, signal?: AbortSignal, options?: WriteOptions): Promise<WriteResult>;

  /** contentHash is the document row's. Drive needs it to find the file by name; path stores ignore it. */
  readDocument(ref: string, signal?: AbortSignal, contentHash?: string | null): Promise<Blob>;

  /** Write the blob before its documents[] reference. The JSON write commits
   * the change atomically, so orphaned blobs are harmless. */
  writeDocument(ref: string, bytes: Blob): Promise<void>;

  /**
   * List direct children ('' for root) up to limit where paging is supported. Only remove
   * imports/pending-<id>.json on commit. Erase records by epoch and tombstone documents.
   */
  list?(folder: string, signal?: AbortSignal, limit?: number): Promise<StoredFile[]>;
  remove?(fileName: string, signal?: AbortSignal): Promise<void>;

  /**
   * Treat onChange as a hint to reread. Focus or visibility catches missed events. localStorage only
   * notifies other same-origin tabs.
   * Handle errors and backoff internally. Only abort ends the loop and must stop all requests. Omit watch
   * for slow polling.
   */
  watch?(fileName: string, onChange: () => void, signal: AbortSignal): void;
}

/** Browser adapters keep sign-in on device. Engine adapters receive a token or path. */
export interface SignInAdapter extends StorageAdapter {
  /** Establish folder/repo-scoped access (OAuth/PKCE or a pasted token). */
  connect(): Promise<void>;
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

/** A fresh cursor misses changes during an outage. Request one catch-up read after recovery. */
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
