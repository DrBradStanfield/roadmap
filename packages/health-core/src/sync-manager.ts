import {
  ConflictError,
  LANDED_HINT,
  LostUpdateError,
  StorageError,
  UNREACHABLE_HINT,
  type StorageAdapter,
  type StorageBackendId,
  type WriteOptions,
} from './adapter';
import { RecordShapeError, SchemaTooNewError } from './migrate';
import { afterWrite, mayHaveLanded } from './write-refusal';

const MAX_SAVE_ATTEMPTS = 5;

const VERIFY_HINT = 'The change may or may not have landed. Read the record again before trying it a second time.';

/** State what landed, what failed and what to do next. Never claim the save succeeded. */
const EARLIER = 'Earlier in this save: ';
function afterLanded(warning: string, then: string): string {
  return `${EARLIER}${warning} Then ${then}`;
}

export interface SyncedFile {
  meta: { lamport: number };
}

export interface SyncContext {
  deviceId: string;
  now: string;
}

export interface DocumentSpec<T extends SyncedFile> {
  fileName: string;
  migrate(raw: unknown, ctx: SyncContext): T;
  /** Merge deterministically. Retrying the same edits must not duplicate them. */
  merge(local: T, base: T, ctx: SyncContext): T;
  /** Append-only row ids checked by verify-after-write. Omit for documents without rows. */
  rowIds?(file: T): string[];
  /** Returns what `expected` lost in the re-read file, or null if intact.
   *  Catches overwritten edits that add no row (erases, profile edits). */
  lostWrite?(expected: T, parsed: T, ctx: SyncContext): string | null;
  /** True when the file, as read back, holds all of `given`, the copy the save was handed. Never pass the merged copy:
   *  a retry starts from the given one and would drop what only an earlier read had. `written` is what this save wrote. */
  holds?(parsed: T, given: T, written: T, ctx: SyncContext): boolean;
  /** Default true. Set false to skip verify-after-write only for best-effort documents. */
  verify?: boolean;
}

export interface SaveResult<T> {
  /** The file actually written. Use it as the new source of truth on this device. */
  file: T;
  version: string;
  /** How many conflict retries happened (0 = clean first write). */
  attempts: number;
  /** The adapter’s note on the write that landed. */
  warning?: string;
  /** The verification read may include changes made after the write. */
  verified?: T;
}

export interface SyncOptions {
  now?: () => string;
}

export class SyncManager<T extends SyncedFile> {
  constructor(
    private readonly adapter: StorageAdapter,
    private readonly deviceId: string,
    private readonly doc: DocumentSpec<T>,
    private readonly opts: SyncOptions = {},
  ) {}

  get backendId(): StorageBackendId {
    return this.adapter.id;
  }

  private ctx(): SyncContext {
    const now = this.opts.now?.() ?? new Date().toISOString();
    return { deviceId: this.deviceId, now };
  }

  async load(signal?: AbortSignal): Promise<T> {
    const { body } = await this.adapter.read(this.doc.fileName, signal);
    return this.doc.migrate(body, this.ctx());
  }

  /** `opts.everyCopy` marks an erase save. */
  async save(local: T, signal?: AbortSignal, opts: { everyCopy?: boolean; observe?: (read: T, local: T) => void; merge?: DocumentSpec<T>['merge'] } = {}): Promise<SaveResult<T>> {
    // Never pass the observer to the adapter.
    const writeOptions: WriteOptions | undefined = opts.everyCopy ? { everyCopy: true } : undefined;
    const { observe: watch } = opts;
    const observe = watch && ((read: T) => watch(read, local));
    // An edit made while this save runs can change `local` in place, and belongs to the next save.
    const given = JSON.stringify(local);
    let lastError: unknown;
    let mayHaveWritten = false;
    let landedWarning: string | undefined;
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
      try {
        const { body: remoteRaw, version } = await this.adapter.read(this.doc.fileName, signal);
        const base = this.doc.migrate(remoteRaw, this.ctx());
        observe?.(base);
        const merged = (opts.merge ?? this.doc.merge)(local, base, this.ctx());
        try {
          const { version: newVersion, warning, written } = await this.adapter.write(this.doc.fileName, merged, version, signal, writeOptions);
          mayHaveWritten = true;
          landedWarning = warning;
          const file = written ? this.doc.migrate(written, this.ctx()) : merged;
          const verified = this.doc.verify !== false ? await this.verifyAfterWrite(file, given, signal, observe) : undefined;
          return { file, version: newVersion, attempts: attempt, ...(warning ? { warning } : {}), ...(verified ? { verified } : {}) };
        } catch (error) {
          lastError = error;
          if (error instanceof LostUpdateError) mayHaveWritten = true;
          // A write may have landed despite a lost response or a 5xx. Preserve the original error.
          else afterWrite(error);
          if (error instanceof ConflictError) continue;
          // The read succeeded. A refusal must not claim nothing was read.
          if (!mayHaveWritten && error instanceof StorageError) error.afterRead = true;
          throw error;
        }
      } catch (error) {
        // A Google Drive copy can disappear between discovery and its version read.
        if (error instanceof ConflictError) {
          lastError = error;
          continue;
        }
        // After an earlier write, later failures cannot justify saying nothing was written.
        if (!mayHaveWritten) throw error;
        // Keep status so a 401 still triggers token refresh on iOS.
        const status = error instanceof StorageError ? error.status : undefined;
        const reason = error instanceof StorageError ? error.reason : undefined;
        const hint = !landedWarning ? VERIFY_HINT : afterLanded(landedWarning, accessRefused(reason)
          ? 'the provider refused this connection’s access. Reconnect the provider, which grants access again, then read the record again to check what landed before retrying.'
          : 'a later step failed, so check what landed: read the record again before trying it a second time.');
        // Keep reason so a revoked grant after the write still prompts reconnect.
        const wrapped = new StorageError(error instanceof Error ? error.message : 'Save failed after a write.', hint, error, status, reason, 'may-have-landed');
        if (landedWarning) wrapped.earlierLanded = true;
        throw wrapped;
      }
    }
    const storm = new StorageError(
      `Save failed after ${MAX_SAVE_ATTEMPTS} attempts — a sync conflict storm`,
      // An earlier attempt may have written before the final conflict.
      landedWarning
        ? afterLanded(landedWarning, 'every later attempt met a sync conflict, so check what landed: read the record again before retrying.')
        : mayHaveWritten
          ? 'Some of it may have landed. Read the record again before retrying.'
          : 'Your data is unharmed and nothing was written. Try again.',
      lastError,
      undefined,
      undefined,
      mayHaveWritten ? 'may-have-landed' : 'refused',
    );
    throw storm;
  }

  private async verifyAfterWrite(expected: T, given: string, signal?: AbortSignal, observe?: (file: T) => void): Promise<T> {
    const { body } = await this.adapter.read(this.doc.fileName, signal);
    if (body == null) {
      throw new StorageError(
        'Verify-after-write failed: the file is missing after a successful write',
        VERIFY_HINT,
        undefined,
        undefined,
        undefined,
        'may-have-landed',
      );
    }
    let parsed: T;
    try {
      parsed = this.doc.migrate(body, this.ctx());
    } catch (error) {
      throw new StorageError('Verify-after-write failed: the written file did not parse', VERIFY_HINT, error, undefined, undefined, 'may-have-landed');
    }
    observe?.(parsed);
    verifyPersistedFile(this.doc, expected, parsed, this.ctx());
    // A file that reads back as written holds it, so only another writer's file is compared.
    if (JSON.stringify(body) !== JSON.stringify(expected) && this.doc.holds?.(parsed, JSON.parse(given) as T, expected, this.ctx()) === false) {
      throw new LostUpdateError('Verify-after-write failed: a change this save was given is not in the file');
    }
    return parsed;
  }
}

export interface StorageFailure {
  message: string;
  hint: string;
}

/** A 403 due to a rate limit does not mean the grant was refused. */
export function accessRefused(reason: StorageError['reason']): boolean {
  return reason === 'auth' || reason === 'forbidden';
}

/** `provider` names the record location, such as a Dropbox record or a file path. */
export function describeStorageFailure(error: unknown, provider: string): StorageFailure {
  if (error instanceof SchemaTooNewError) {
    return {
      message:
        `This record was written by a newer version of the app: schema v${error.fileVersion}, ` +
        `and this tool understands v${error.appVersion}`,
      // No claim about reads: on Google Drive a newer copy beside readable ones only pauses saves.
      hint: 'Nothing was written. Open the app, which will update it.',
    };
  }
  if (error instanceof RecordShapeError) {
    return {
      message: `${provider} is not a health-roadmap.json — ${error.detail}`,
      hint: 'Point at the record file itself. Nothing was changed.',
    };
  }
  // Handle LostUpdateError before ConflictError. A failed verification cannot rule out a write.
  if (error instanceof LostUpdateError) {
    return {
      message: `${provider} was overwritten by another writer while this change was being saved`,
      hint: 'Some of this change may have landed. Read the record again before trying it a second time.',
    };
  }
  if (error instanceof ConflictError) {
    return {
      message: `${provider} changed while this change was being written`,
      hint: 'Nothing was written. Read the record again, then retry.',
    };
  }
  if (error instanceof StorageError && accessRefused(error.reason)) {
    if (mayHaveLanded(error)) {
      return {
        message: `${provider} refused this connection’s access after a change was sent`,
        hint: error.earlierLanded && error.hint
          ? error.hint
          : `${RECONNECT_HINT} The change may have landed: read the record again before retrying.`,
      };
    }
    return {
      message: `${provider} refused this connection’s access. ${untouched(error)}`,
      hint: RECONNECT_HINT,
    };
  }
  if (error instanceof StorageError && error.hint) {
    return { message: error.message, hint: error.hint };
  }
  if (error instanceof StorageError) return unworded(error, provider);
  if (typeof error === 'object' && error !== null && mayHaveLanded(error)) {
    return { message: `${provider} did not answer`, hint: LANDED_HINT };
  }
  return {
    message: `${provider} did not answer. Nothing was written`,
    hint: UNREACHABLE_HINT,
  };
}

const RECONNECT_HINT = 'Reconnect the provider, which grants access again.';

export function untouched(error: StorageError): string {
  return error.afterRead ? 'Nothing was written' : 'Nothing was read and nothing was written';
}

/** `fetchOrFail` supplies a hint when there is no answer.
 *  Here a non-refusal without status means the answer was unusable. */
function unworded(error: StorageError, provider: string): StorageFailure {
  if (error.outcome === 'refused') {
    if (error.reason === 'writes-stopped') return { message: 'Saving has stopped here. Nothing was written', hint: 'Sign in again to save here.' };
    if (error.reason === 'reconnect') return { message: `${provider} needs to be reconnected. Nothing was written`, hint: RECONNECT_HINT };
    return { message: `${provider} refused the ${error.afterRead ? 'change' : 'request'}. Nothing was written`, hint: UNREACHABLE_HINT };
  }
  const answer = error.status !== undefined ? `${provider} returned an error` : `${provider} returned an answer that could not be used`;
  return error.outcome === 'may-have-landed'
    ? { message: answer, hint: LANDED_HINT }
    : { message: `${answer}. Nothing was written`, hint: UNREACHABLE_HINT };
}

/** A SyntaxError cause here is assumed to mean the device copy failed to parse. */
export function isRecordRefusal(error: unknown): boolean {
  return error instanceof SchemaTooNewError || error instanceof RecordShapeError
    || (error instanceof StorageError && error.cause instanceof SyntaxError);
}

/** Do not present unexpected failures as something the user can fix. */
export function isStorageFailure(error: unknown): boolean {
  return error instanceof StorageError || error instanceof ConflictError
    || error instanceof SchemaTooNewError || error instanceof RecordShapeError;
}

/** Shared exact-target verification: aggregate reads must not mask a lost row. */
export function verifyPersistedFile<T extends SyncedFile>(doc: DocumentSpec<T>, expected: T, parsed: T, ctx: SyncContext): void {
  // An older revision can mean an overwrite or a stale replica. A newer revision alone is no error.
  if (parsed.meta.lamport < expected.meta.lamport) {
    throw new LostUpdateError('Verify-after-write failed: the written revision is older than expected');
  }
  // A concurrent writer can advance Lamport while dropping our rows.
  if (doc.rowIds) {
    const present = new Set(doc.rowIds(parsed));
    const missing = doc.rowIds(expected).filter((id) => !present.has(id));
    if (missing.length > 0) {
      // On Google Drive another writer can slip between the version check and upload.
      // Re-merging append-only rows is safe even if they were written twice.
      throw new LostUpdateError(
        `Verify-after-write failed: ${missing.length} row(s) that were just written are not in the file`,
      );
    }
  }
  // Re-merging can restore the write or adopt a newer erase.
  const lost = doc.lostWrite?.(expected, parsed, ctx);
  if (lost) throw new LostUpdateError(`Verify-after-write failed: ${lost} is not in the file`);
}
