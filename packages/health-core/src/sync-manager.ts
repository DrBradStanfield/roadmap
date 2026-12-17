/**
 * SyncManager — the one object the widget uses for all persistence. It sits
 * above a single StorageAdapter and implements the optimistic-concurrency
 * read-merge-write loop (implementation plan §5.3) for ONE named document:
 *
 *   save(local):
 *     1. read remote {body, version}
 *     2. base = doc.migrate(remote)        // normalise + gate schema version (H7)
 *     3. merged = doc.merge(local, base)   // deterministic conflict-free merge
 *     4. write(merged, expectedVersion=version)
 *        - on ConflictError (remote moved): retry from 1 (bounded)
 *     5. verify-after-write (re-read, must parse + lamport not regressed) (H5)
 *
 * The merge is what makes concurrent multi-device edits safe; the version
 * precondition is what makes a lost-update impossible.
 *
 * Schema knowledge is injected as a DocumentSpec, so the SAME loop syncs both
 * `health-roadmap.json` (ROADMAP_DOC, defined beside its store) and
 * `chat-history.json` (CHAT_HISTORY_DOC) — one SyncManager instance per
 * document, both over the same adapter.
 */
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

/** The write landed and the re-read disagreed, so the caller cannot say either way. */
const VERIFY_HINT = 'The change may or may not have landed. Read the record again before trying it a second time.';

/**
 * A failure after a write that landed with a warning: what landed comes first,
 * then what failed and what to do, and nothing claims the save succeeded
 * (US-31 AC8a). `describeStorageFailure` passes such a hint through as it is.
 */
const EARLIER = 'Earlier in this save: ';
function afterLanded(warning: string, then: string): string {
  return `${EARLIER}${warning} Then ${then}`;
}

/** Every synced document carries the lamport meta the verify step relies on. */
export interface SyncedFile {
  meta: { lamport: number };
}

export interface SyncContext {
  deviceId: string;
  now: string;
}

/**
 * Everything schema-specific about one synced JSON file: its name, how a raw
 * (possibly null/old/foreign) body becomes a valid T, and how two valid Ts
 * merge deterministically.
 */
export interface DocumentSpec<T extends SyncedFile> {
  fileName: string;
  migrate(raw: unknown, ctx: SyncContext): T;
  merge(local: T, base: T, ctx: SyncContext): T;
  /** The ids of the append-only rows in this document, so the verify step can
   *  see that what was just written is actually there. Optional: a document
   *  with no rows (chat history) has nothing to check. */
  rowIds?(file: T): string[];
  /** What of `expected` the re-read file does not hold, or null when it holds
   *  all of it: a write that adds no row (an erase, a profile edit) leaves the
   *  row check nothing to notice when another writer replaced it. */
  lostWrite?(expected: T, parsed: T, ctx: SyncContext): string | null;
  /** Set false to skip the verify-after-write re-read (H5). Default true —
   *  right for health-record data; best-effort documents (chat history) can
   *  drop it and save a full-file transfer per save. */
  verify?: boolean;
}

export interface SaveResult<T> {
  file: T;
  version: string;
  /** How many conflict retries happened (0 = clean first write). */
  attempts: number;
  /** The adapter's note on the write that landed (`WriteResult.warning`). */
  warning?: string;
  /** What the check after the write read back, when it ran: the written file
   *  plus whatever another writer added meanwhile (US-11 AC15). */
  verified?: T;
}

export interface SyncOptions {
  /** Injectable clock so tests/harness are deterministic. */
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

  /** Load the document, normalising whatever is in the cloud (or empty). */
  async load(signal?: AbortSignal): Promise<T> {
    const { body } = await this.adapter.read(this.doc.fileName, signal);
    return this.doc.migrate(body, this.ctx());
  }

  /**
   * Persist `local`, merging in any concurrent remote changes. Returns the
   * merged file actually written (the new source of truth for this device).
   * `opts.everyCopy`: this is the erase's own save (US-10 AC4a).
   */
  async save(local: T, signal?: AbortSignal, opts: { everyCopy?: boolean; observe?: (read: T, local: T) => void } = {}): Promise<SaveResult<T>> {
    // The adapter's contract (`WriteOptions`) gets only what is its own; the observer never reaches an adapter.
    const writeOptions: WriteOptions | undefined = opts.everyCopy ? { everyCopy: true } : undefined;
    const { observe: watch } = opts;
    const observe = watch && ((read: T) => watch(read, local));
    let lastError: unknown;
    let mayHaveWritten = false;
    // The adapter's note on a landed write, kept for a failure that follows it.
    let landedWarning: string | undefined;
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
      try {
        const { body: remoteRaw, version } = await this.adapter.read(this.doc.fileName, signal);
        const base = this.doc.migrate(remoteRaw, this.ctx());
        observe?.(base);
        const merged = this.doc.merge(local, base, this.ctx());
        try {
          const { version: newVersion, warning, written } = await this.adapter.write(this.doc.fileName, merged, version, signal, writeOptions);
          mayHaveWritten = true;
          landedWarning = warning;
          const file = written ? this.doc.migrate(written, this.ctx()) : merged;
          const verified = this.doc.verify !== false ? await this.verifyAfterWrite(file, signal, observe) : undefined;
          return { file, version: newVersion, attempts: attempt, ...(warning ? { warning } : {}), ...(verified ? { verified } : {}) };
        } catch (error) {
          lastError = error;
          if (error instanceof LostUpdateError) mayHaveWritten = true;
          // A write that threw may still have landed (a lost answer, a 5xx): its adapter says so in
          // its outcome; one it did not name is marked, never rewrapped, so its words stay (lead S57).
          else afterWrite(error);
          if (error instanceof ConflictError) continue; // remote moved — re-read & re-merge
          // This save's read answered before its write failed, so its words cannot say nothing was read (US-10 AC20).
          if (!mayHaveWritten && error instanceof StorageError) error.afterRead = true;
          throw error;
        }
      } catch (error) {
        // The read itself can conflict: a Drive copy found in discovery was
        // gone by its version read. The remote moved, as on a write conflict,
        // so read and merge again rather than fail the save (US-10 AC4c).
        if (error instanceof ConflictError) {
          lastError = error;
          continue;
        }
        // Later reads, schema gates, access failures and cancellation cannot
        // undo an earlier write. Preserve the cause, but not its no-write/status certainty.
        if (!mayHaveWritten) throw error;
        // The status stays, so a 401 still refreshes the token (iOS).
        const status = error instanceof StorageError ? error.status : undefined;
        const reason = error instanceof StorageError ? error.reason : undefined;
        const hint = !landedWarning ? VERIFY_HINT : afterLanded(landedWarning, accessRefused(reason)
          ? 'the provider refused this connection’s access. Reconnect the provider, which grants access again, then read the record again to check what landed before retrying.'
          : 'a later step failed, so check what landed: read the record again before trying it a second time.');
        // The reason stays too, so a revoked grant met after the write is still a reconnect (US-09 AC30).
        const wrapped = new StorageError(error instanceof Error ? error.message : 'Save failed after a write.', hint, error, status, reason, 'may-have-landed');
        if (landedWarning) wrapped.earlierLanded = true;
        throw wrapped;
      }
    }
    const storm = new StorageError(
      `Save failed after ${MAX_SAVE_ATTEMPTS} attempts — a sync conflict storm`,
      // Any earlier attempt may have written, even if the final conflict
      // refused its upload. Track the whole save, not just the last error.
      landedWarning
        ? afterLanded(landedWarning, 'every later attempt met a sync conflict, so check what landed: read the record again before retrying.')
        : mayHaveWritten
          ? 'Some of it may have landed. Read the record again before retrying.'
          : 'Your data is unharmed and nothing was written. Try again.',
      lastError,
      undefined,
      undefined,
      // Every attempt's write was refused as a conflict, unless one went out first.
      mayHaveWritten ? 'may-have-landed' : 'refused',
    );
    throw storm;
  }

  /**
   * Re-read after writing to catch a half-write / corruption (H5). Tolerates a
   * concurrent newer write (lamport advanced) — that's not corruption. Throws
   * only if the file is gone, unparseable, or its lamport regressed below ours.
   */
  private async verifyAfterWrite(expected: T, signal?: AbortSignal, observe?: (file: T) => void): Promise<T> {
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
    return parsed;
  }
}

/**
 * One storage failure, in the words the surface above will say — the hosted
 * MCP server, the stdio server and the CLI all print this and nothing of their
 * own, so a conflict storm reads the same wherever the user meets it.
 * `provider` names what holds the record: 'The record in Dropbox', or a path.
 *
 * The fallback never blames the user: a failure nobody anticipated is ours.
 */
export interface StorageFailure {
  /** One plain line. */
  message: string;
  /** What to do about it. */
  hint: string;
}

/** A token or a grant the provider refused (a 401 or a 403 that is not a limit). */
export function accessRefused(reason: StorageError['reason']): boolean {
  return reason === 'auth' || reason === 'forbidden';
}

export function describeStorageFailure(error: unknown, provider: string): StorageFailure {
  if (error instanceof SchemaTooNewError) {
    return {
      message:
        `This record was written by a newer version of the app: schema v${error.fileVersion}, ` +
        `and this tool understands v${error.appVersion}`,
      // No claim about reads: a lone newer record cannot be read here, but on
      // Drive a newer copy beside readable ones only pauses saves (US-10 AC4a).
      hint: 'Nothing was written. Open the app, which will update it.',
    };
  }
  if (error instanceof RecordShapeError) {
    return {
      message: `${provider} is not a health-roadmap.json — ${error.detail}`,
      hint: 'Point at the record file itself. Nothing was changed.',
    };
  }
  // Before the plain ConflictError branch: a lost update is the one conflict
  // where the write DID happen and was then overwritten, so "nothing was
  // written" would be the comfortable answer and the wrong one.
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
  // A rejected token is not an unreachable folder: the connection is alive but
  // buys nothing — a scope change, or the folder removed. Sending the user to
  // check a folder that is fine never gets them anywhere; reconnecting does.
  if (error instanceof StorageError && accessRefused(error.reason)) {
    // A refusal after a write went out cannot say nothing was written: say both.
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
  // A failure after a write went out, with no words of its own: it may have landed.
  if (typeof error === 'object' && error !== null && mayHaveLanded(error)) {
    return { message: `${provider} did not answer`, hint: LANDED_HINT };
  }
  return {
    message: `${provider} did not answer. Nothing was written`,
    hint: UNREACHABLE_HINT,
  };
}

const RECONNECT_HINT = 'Reconnect the provider, which grants access again.';

/** What a refusal that stored nothing left alone: a save's write fails after its own read answered (US-10 AC20). */
export function untouched(error: StorageError): string {
  return error.afterRead ? 'Nothing was written' : 'Nothing was read and nothing was written';
}

/**
 * The one table for a storage failure with no words of its own (US-10 AC20, lead A34), keyed by
 * its outcome and, where the words differ, its reason. A failure with a status got an answer: an
 * error. One that is not a refusal and has no status came with an answer that could not be used:
 * `fetchOrFail`'s no-answer always carries words of its own.
 */
function unworded(error: StorageError, provider: string): StorageFailure {
  if (error.outcome === 'refused') {
    if (error.reason === 'writes-stopped') return { message: 'Saving has stopped here. Nothing was written', hint: 'Sign in again to save here.' };
    // A revoked grant is only mended by a new sign-in, so "try once more" would not help (US-09 AC30).
    if (error.reason === 'reconnect') return { message: `${provider} needs to be reconnected. Nothing was written`, hint: RECONNECT_HINT };
    return { message: `${provider} refused the ${error.afterRead ? 'change' : 'request'}. Nothing was written`, hint: UNREACHABLE_HINT };
  }
  const answer = error.status !== undefined ? `${provider} returned an error` : `${provider} returned an answer that could not be used`;
  return error.outcome === 'may-have-landed'
    ? { message: answer, hint: LANDED_HINT }
    : { message: `${answer}. Nothing was written`, hint: UNREACHABLE_HINT };
}

/**
 * A record this build refuses (US-65 AC5): a newer schema, not a record, or
 * not JSON. The device copy's parse failure is the one `StorageError` whose
 * cause is a `SyntaxError` (local-storage-adapter.ts `readSync`).
 */
export function isRecordRefusal(error: unknown): boolean {
  return error instanceof SchemaTooNewError || error instanceof RecordShapeError
    || (error instanceof StorageError && error.cause instanceof SyntaxError);
}

/** The failures storage is allowed to have. Anything else is a bug in us, and
 *  must not be dressed up as something the user can fix. */
export function isStorageFailure(error: unknown): boolean {
  return error instanceof StorageError || error instanceof ConflictError
    || error instanceof SchemaTooNewError || error instanceof RecordShapeError;
}

/** Shared exact-target verification: aggregate reads must not mask a lost row. */
export function verifyPersistedFile<T extends SyncedFile>(doc: DocumentSpec<T>, expected: T, parsed: T, ctx: SyncContext): void {
  // A revision older than the one we just wrote means somebody overwrote it
  // (or the backend answered from a stale replica). Both are lost updates and
  // both are fixed the same way — re-read, re-merge, write again — so this is
  // retryable, not fatal.
  if (parsed.meta.lamport < expected.meta.lamport) {
    throw new LostUpdateError('Verify-after-write failed: the written revision is older than expected');
  }
  // Lamport alone cannot see a lost update: a concurrent writer that dropped
  // our rows advances it. The rows themselves are append-only, so every id we
  // wrote must still be there — this is what makes a lost edit REPORTED
  // rather than confirmed (mcp-architecture.md §7, Drive step 3).
  if (doc.rowIds) {
    const present = new Set(doc.rowIds(parsed));
    const missing = doc.rowIds(expected).filter((id) => !present.has(id));
    if (missing.length > 0) {
      // Retryable on purpose: re-reading and re-merging puts the rows back,
      // and the merge is append-only so writing them twice is the same as
      // writing them once. On Drive this is the ONLY thing that sees a writer
      // who landed between the version check and the upload (§7 step 3 → 4).
      throw new LostUpdateError(
        `Verify-after-write failed: ${missing.length} row(s) that were just written are not in the file`,
      );
    }
  }
  // Retryable like a lost row: the re-merge puts the write back, or takes in
  // the newer erase that decides it.
  const lost = doc.lostWrite?.(expected, parsed, ctx);
  if (lost) throw new LostUpdateError(`Verify-after-write failed: ${lost} is not in the file`);
}
