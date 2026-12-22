import { ConflictError, httpStatusTag, StorageError } from '@roadmap/health-core/adapter';
export { HTTP_STATUS_TAGS } from '@roadmap/health-core/adapter';
import { RecordShapeError, SchemaTooNewError } from '@roadmap/health-core/migrate';

/** Expected transport interruptions stay quiet without retaining raw messages. */
export const EXPECTED_NETWORK_ERRORS = [
  /Failed to fetch/,
  /Load failed/,
  /NetworkError when attempting to fetch resource/,
  /did not answer/,
  /The operation was aborted/,
];

type RecordFailure =
  | 'Document file not stored'
  | 'Document write busy'
  | 'Cloud sync failed'
  | 'Chat-history erase failed'
  | 'Chat-history save failed'
  | 'Chat reply mark failed'
  | 'Apple Health read failed'
  | 'Chat-history read failed'
  | 'Chat send failed'
  | 'Chat delete failed'
  | 'Chat stream line was not JSON'
  | 'Chat stream ended without an answer'
  | 'Pre-erase teardown failed'
  | 'Record upkeep failed'
  | 'Erase failed'
  | 'Cloud connect failed'
  | 'Cloud record could not be loaded'
  | 'Upload processing failed'
  | 'Upload save failed'
  | 'Page-hide save failed'
  | 'Chat load failed'
  | 'Chat list failed';

/** The device refusing a health write after a log-off (US-09 AC2c): a
 *  refusal the page asked for, not a failure. The record save, the document
 *  write, the erase and the upload save do not report it; a chat save on such
 *  a page is never attempted (A15, A19). */
export class WritesStoppedError extends StorageError {
  constructor() {
    super('On-device roadmap persistence stopped for logout.', undefined, undefined, undefined, 'writes-stopped', 'refused');
    this.name = 'WritesStoppedError';
  }
}

/** A device write refused because this page may no longer write here (US-09 AC59): read from the typed reason set
 *  where it was raised (root fix R6), so the session's own gate counts too, never the class or the words. A refusal
 *  SyncManager rewrapped after a write keeps the reason but may have landed, so it is not one. */
export function writesStopped(error: unknown): boolean {
  return error instanceof StorageError && error.reason === 'writes-stopped' && error.outcome === 'refused';
}

/** Fresh exception: no provider text, original cause or document reference. */
export function recordFailure(error: unknown, message: RecordFailure): Error {
  const interruption = error instanceof Error && EXPECTED_NETWORK_ERRORS.some(pattern => pattern.test(error.message));
  return new Error(interruption ? 'Network request did not answer' : message);
}

const STORAGE_FAILURE_CLASSES = ['QuotaExceededError', 'SecurityError', 'TypeError', 'ReferenceError'];

/** The browser's own name for a refused device write, from a closed list —
 *  quota versus blocked storage (Sentry JAVASCRIPT-REMIX-6M). Read only from
 *  the adapter's wrapped cause: a bare TypeError elsewhere in the save path
 *  is a defect or a dead network, not a storage class. A name, never the
 *  message, so it survives the scrub value-free. */
export function storageFailureClass(error: unknown): string {
  const cause = error instanceof StorageError ? error.cause : undefined;
  const name = cause instanceof Error || cause instanceof DOMException ? cause.name : '';
  return STORAGE_FAILURE_CLASSES.includes(name) ? name : 'other';
}

export const CAUSE_CLASS_TAGS = ['SyntaxError', 'ConflictError', 'StorageError', 'DOMException', 'Error', 'none', 'other'];

/** What a StorageError wrapped, from a closed list (US-09 AC28, Sentry
 *  JAVASCRIPT-REMIX-77): a corrupt read (SyntaxError) and a conflict read
 *  apart from the refusals `cause=other` pools. AC29 splits the rest:
 *  StorageError is a failure after the write landed, wrapped again by the
 *  save; DOMException is a refused device write whose browser name is off
 *  the `cause` list (a full disk, a corrupt store); Error is any other Error;
 *  other is a thrown non-Error (Firefox's XPCOM Exception, a string). `none` when there is no
 *  StorageError cause. A class, never the message. */
export function storageCauseClass(error: unknown): string {
  const cause = error instanceof StorageError ? error.cause : undefined;
  return cause === undefined ? 'none'
    : cause instanceof ConflictError ? 'ConflictError'
    : cause instanceof SyntaxError ? 'SyntaxError'
    : cause instanceof StorageError ? 'StorageError'
    : cause instanceof DOMException ? 'DOMException'
    : cause instanceof Error ? 'Error'
    : 'other';
}

export const ERROR_CLASS_TAGS = ['StorageError', 'ConflictError', 'SchemaTooNewError', 'RecordShapeError', 'other'];

/** The step a strict capture names (US-09 AC6e): `op` for a record operation, `branch` for an upload save's branch.
 *  Callers type the tag with these words and the Sentry scrub keeps only these words. Fixed words, never a value. */
export const OP_TAGS = ['write-document', 'write-document-busy', 'read-document', 'persist', 'log-off', 'log-off-device', 'copy-down',
  'copy-to-device', 'migrate-up', 'load', 'delete-all', 'mirror-write', 'clear-off-file', 'after-save'] as const;
export type OpTag = typeof OP_TAGS[number];
export const BRANCH_TAGS = ['measurements', 'documents', 'labValues', 'original', 'reread', 'commit'] as const;
export type BranchTag = typeof BRANCH_TAGS[number];

/** What a fixed-message capture still needs to be read (US-09 AC6c): the
 *  error's class and the provider's HTTP status class, each from a closed
 *  list, so a refused token (401/403) reads apart from a rate limit (429) or
 *  an outage (5xx). Literal names, since a minified bundle renames classes.
 *  The status is the one a StorageError carries: the Drive, Dropbox, GitHub
 *  and WebDAV adapters set it wherever they throw beside a response, the OAuth exchange
 *  and Dropbox's token refresh included. Drive's refresh-path errors ("retry
 *  later", "needs to be reconnected") read `none`: their status is not kept
 *  across the refresh, since overlapping refreshes would race. A network
 *  failure and a check that made no request also read `none`.
 *  Never the message or the body. */
export function failureTags(error: unknown): { errorClass: string; httpStatus: string } {
  const errorClass = error instanceof StorageError ? 'StorageError'
    : error instanceof ConflictError ? 'ConflictError'
    : error instanceof SchemaTooNewError ? 'SchemaTooNewError'
    : error instanceof RecordShapeError ? 'RecordShapeError'
    : 'other';
  return { errorClass, httpStatus: httpStatusTag(error) };
}
