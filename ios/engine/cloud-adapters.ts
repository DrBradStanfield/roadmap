// The two stores a phone cloud session stands on (US-25 AC11, US-09 AC4;
// ios/architecture.md D5): the user's Dropbox or Google Drive, through
// health-core's own REST adapters, and the phone's own record file as the
// device mirror. Both are built from the natives Swift supplies. Web twins:
// widget-src/src/storage/dropbox.ts and drive.ts (the cloud) and
// local-storage-adapter.ts (the mirror). Also: how a cloud failure is named for Swift.
import { ROADMAP_FILE_NAME, StorageError, ConflictError, LostUpdateError, UNREACHABLE_HINT, untilAborted, type ReadResult, type StorageAdapter, type WriteOptions, type WriteResult } from '../../packages/health-core/src/adapter';
import { DropboxAdapter } from '../../packages/health-core/src/dropbox-rest';
import { DriveAdapter } from '../../packages/health-core/src/drive-rest';
import { eraseHeldWords, heldErase } from '../../packages/health-core/src/erase-held';
import { SchemaTooNewError } from '../../packages/health-core/src/migrate';
import { describeStorageFailure } from '../../packages/health-core/src/sync-manager';
import { mayHaveLanded } from '../../packages/health-core/src/write-refusal';
import { ROADMAP_DOC } from '../../packages/health-core/src/roadmap-doc';
import { newerRecord } from './contract-reminder-refusal';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { NativeError, readTokenCause, sessionToken } from './shim';
import type { CloudWord, FAILURE_KINDS } from './cloud-words';
import { CloudFailure } from './failure';

export type Provider = 'dropbox' | 'google-drive';

export const LABELS: Record<Provider, string> = { dropbox: 'Dropbox', 'google-drive': 'Google Drive' };

/** What Swift gives the sync (CloudSync.swift, EngineNatives.swift). */
export interface CloudNatives {
  /** A current access token. `force` after the provider refused the last one.
   *  The token is the sentinel `native-token:<provider>`: Swift keeps the real one
   *  and swaps it in on an allowed call only (EngineHTTP.swift, US-25 AC18).
   *  On failure, `error` says why and `signIn` whether only signing in again
   *  fixes it (a refresh token the provider refused) or a retry may (no network), and
   *  `cause` why, typed (shim.ts TokenCause; builds 11 to 13 send none). */
  accessToken(provider: Provider, force: boolean, done: (token: string | null, error: string | null, signIn: boolean, cause?: string) => void): void;
  /** The phone's record file: `{"text": "..."}`, `{"text": null}` when there is
   *  none, or `{"error": "..."}` when it cannot be read. */
  phoneRead(): string;
  /** Writes the phone's record file atomically; answers the error, or '' when it landed. */
  phoneWrite(text: string): string;
  phoneRemove(): void;
  /** The marker that says the phone holds changes the cloud lacks (US-09 AC4), as a
   *  generation: 0 when it is not set, and a higher number at every 'set'.
   *  'clear-if:<n>' clears it only while it is still at generation n, so a session
   *  never clears a marker set after it read the phone. Answers the generation after. */
  pending(op: 'get' | 'set' | `clear-if:${number}`, erase?: { read?: string } | { expected: string; write: string }): number;
  /** Tells Swift what happened in session `session`: 'saving', 'saved',
   *  'synced', 'failed' or 'changed'. Swift drops news from any session but the
   *  one it shows. Never a log: 'changed' carries the record, which Swift only shows. */
  notify(...args: [event: 'synced', payload: CloudWord<'synced'>, session: number]
    | [event: 'saving' | 'saved' | 'failed' | 'changed', payload: string, session: number]): void;
}

declare const __native: CloudNatives;

/** The provider refused the token, or the user must sign in again. Raised before its call, so nothing was sent. */
class SignInError extends StorageError {
  constructor(message: string) {
    super(message, undefined, undefined, 401, undefined, 'refused');
    this.name = 'SignInError';
  }
}

export function accessToken(provider: Provider, force: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    __native.accessToken(provider, force, (token, error, signIn, cause) => {
      if (token) resolve(token);
      else if (signIn) reject(new SignInError(error ?? `${LABELS[provider]} needs you to sign in again.`));
      else {
        const failure = new StorageError(error ?? `${LABELS[provider]} did not answer`, UNREACHABLE_HINT, undefined, undefined, undefined, 'no-answer');
        // Only a token endpoint that never answered is an outage: a Keychain that will not
        // save, or another status, is not (S50b). Builds 11 to 13 say so only in words.
        const typed = readTokenCause(cause);
        if (typed === undefined ? error !== null && / did not answer\./.test(error) : typed === 'no-answer') NO_ANSWER.add(failure);
        reject(failure);
      }
    });
  });
}

/** Token refreshes whose network call got no answer (`accessToken`): a known outage (S50b). */
const NO_ANSWER = new WeakSet<object>();

/** Builds 11 to 13 send no typed reason, so only these words of theirs tell a request they
 *  never sent (the allow-list's refusal, a missing token) from a network failure. */
const LEGACY_REFUSALS: readonly string[] = ['This app does not send that request.', 'Not signed in.'];

/** URLError codes of a network failure known to pass: no connection, a lost or timed-out one,
 *  a host not found or not reached, mobile data off or roaming barred for the app, and TLS or
 *  certificate failures (a Wi-Fi login page, a clock far wrong; owner, 2026-12-02). */
const PASSING_NETWORK_CODES: ReadonlySet<number> = new Set([
  -1009, -1005, -1001, -1004, -1003, -1006, // notConnectedToInternet, networkConnectionLost, timedOut, cannotConnectToHost, cannotFindHost, dnsLookupFailed
  -1020, -1018, // dataNotAllowed, internationalRoamingOff
  -1200, -1201, -1202, -1203, -1204, -1205, -1206, // secureConnectionFailed and the certificate codes
]);

/** Whether a request the native layer answered with no response may pass: 'transient', or 'unknown'.
 *  The words decide only when no reason was sent; a reason sent but unreadable is unknown. */
export function nativeOutcome(error: NativeError): 'transient' | 'unknown' {
  const native = error.native;
  if (native === undefined) return LEGACY_REFUSALS.includes(error.message) ? 'unknown' : 'transient';
  if (native.kind === 'refused' || native.kind === 'unreadable') return 'unknown';
  if (native.kind === 'no-token') return native.cause === 'no-answer' ? 'transient' : 'unknown';
  return PASSING_NETWORK_CODES.has(native.code) ? 'transient' : 'unknown';
}

/** 401s refreshOn401 did not retry: no fresh token was tried, so the next call starts on one (S57b). */
const REFRESH_SKIPPED = new WeakSet<object>();

/** A call the provider refused with 401 runs once more on a forced token refresh. */
async function refreshOn401<T>(call: (force: boolean) => Promise<T>): Promise<T> {
  try {
    return await call(false);
  } catch (error) {
    if (!(error instanceof StorageError) || error.status !== 401 || error instanceof SignInError) throw error;
    // Not after an upload that may have landed (Drive's verify read): the retry's own answer
    // would replace that mark, and an erase could be put back over a cloud that holds it (S57).
    if (mayHaveLanded(error)) {
      REFRESH_SKIPPED.add(error);
      throw error;
    }
    return call(true);
  }
}

/** Whether the next token ask must force a refresh (S57b): 'owed' after a 401 refreshOn401 did not
 *  retry. A call claims an owed refresh when it asks, before its await, so a call already waiting on
 *  a token never pays it off; a claimed ask that fails owes it again (US-25 AC38). */
type RefreshState = { kind: 'current' } | { kind: 'owed' };
type RefreshEvent = { type: 'unretried-401' } | { type: 'claimed' } | { type: 'claim-failed' };

export function refreshTransition(_state: RefreshState, event: RefreshEvent): RefreshState {
  return { kind: event.type === 'claimed' ? 'current' : 'owed' };
}

/** True when `error`, or an error it wraps (SyncManager rewraps), is a 401 refreshOn401 did not retry. */
function refreshSkipped(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 8; e = e.cause, depth++) if (REFRESH_SKIPPED.has(e)) return true;
  return false;
}

/**
 * The user's cloud, through health-core's own REST adapter, with a fresh
 * access token for each call (the phone refreshes with PKCE, in Swift). A
 * call the provider refuses with 401 runs once more on a forced refresh.
 * The adapters are the phone's own, so they file documents
 * (`{ documents: 'write' }`, US-52 AC13d); the record calls are unchanged.
 * A document ref is a folder path ('Letters/2026-01-01 Clinic letter.pdf')
 * for both providers, as `saveDocuments` builds it.
 */
export class PhoneCloudAdapter implements StorageAdapter {
  readonly id: Provider;
  readonly label: string;
  private current: { token: string; adapter: StorageAdapter } | null = null;
  private refresh: RefreshState = { kind: 'current' };
  /** Drive's record copies, kept across token refreshes (US-10 AC4a). */
  private readonly recordIds = new Set<string>();

  private readonly life = new AbortController();
  /** The session has closed: what is under way stops and nothing more is sent. */
  end(): void { this.life.abort(); }

  /** Record writes that reached or may have reached the cloud since the erase began (US-25 AC34). */
  writesOut = 0;

  constructor(private readonly provider: Provider, private readonly session: number) {
    this.id = provider;
    this.label = LABELS[provider];
  }

  /** The record as the newest read found it, the session's open read included:
   *  what an open compares its moved record with (US-66 AC14). */
  lastRecord: unknown = null;
  /** Record reads the cloud answered, a missing file included. */
  recordReads = 0;

  async read(fileName: string, signal?: AbortSignal): Promise<ReadResult> {
    const result = await this.run((cloud) => cloud.read(fileName, signal));
    if (fileName === ROADMAP_FILE_NAME) {
      this.lastRecord = result.body;
      this.recordReads += 1;
    }
    return result;
  }

  async write(fileName: string, body: object, expectedVersion: string | null, signal?: AbortSignal, options?: WriteOptions): Promise<WriteResult> {
    // Sync status is the record's: the chat file's writes say nothing (adversary R3).
    const record = fileName === ROADMAP_FILE_NAME;
    if (record) __native.notify('saving', '', this.session);
    const written = await this.run((cloud) => cloud.write(fileName, body, expectedVersion, signal, options)).catch((error: unknown) => {
      // Drive's LostUpdateError follows a write that landed; a plain conflict carries no outcome, stored nothing.
      if (record && (error instanceof LostUpdateError || mayHaveLanded(error))) this.writesOut += 1;
      throw error;
    });
    if (record) {
      this.writesOut += 1;
      __native.notify('saved', '', this.session);
    }
    return written;
  }

  async appleHealthCopies(): Promise<StorageAdapter[]> {
    const ids = await this.run(async (cloud) => (cloud instanceof DriveAdapter ? cloud.appleHealthCopyIds() : null));
    return ids === null ? [this] : ids.map((id) => ({
      id: this.id,
      label: this.label,
      read: (name) => this.run((cloud) => (cloud instanceof DriveAdapter ? cloud.readCopy(id) : cloud.read(name))),
      write: (name, body, expected) => this.run((cloud) => (cloud instanceof DriveAdapter ? cloud.writeCopy(id, body, expected) : cloud.write(name, body, expected))),
      readDocument: (ref, signal) => this.readDocument(ref, signal),
      writeDocument: (ref, bytes) => this.writeDocument(ref, bytes),
    }));
  }

  readDocument(ref: string, signal?: AbortSignal, contentHash?: string | null): Promise<Blob> {
    return this.run((cloud) => cloud.readDocument(ref, signal, contentHash));
  }

  writeDocument(ref: string, bytes: Blob): Promise<void> {
    return this.run((cloud) => cloud.writeDocument(ref, bytes));
  }

  private async run<T>(call: (cloud: StorageAdapter) => Promise<T>): Promise<T> {
    try {
      return await refreshOn401(async (force) => call(await this.adapter(force)));
    } catch (error) {
      // The failed write is not retried; the same error goes on, its mark intact.
      if (refreshSkipped(error)) this.refresh = refreshTransition(this.refresh, { type: 'unretried-401' });
      throw error;
    }
  }

  /** One adapter per token, so Drive's file-id cache lives as long as the token. */
  private async adapter(force: boolean): Promise<StorageAdapter> {
    const claimed = this.refresh.kind === 'owed';
    if (claimed) this.refresh = refreshTransition(this.refresh, { type: 'claimed' });
    const token = await untilAborted(this.label, accessToken(this.provider, force || claimed), this.life.signal).catch((error: unknown) => {
      if (claimed) this.refresh = refreshTransition(this.refresh, { type: 'claim-failed' });
      throw error;
    });
    if (this.current?.token !== token) {
      const options = { documents: 'write' } as const;
      // No oldest-first chat lookup: EngineHTTP.swift allows no orderBy (US-10 AC4a).
      const own = sessionToken(token, this.life.signal);
      this.current = { token, adapter: this.provider === 'dropbox' ? new DropboxAdapter(own, options) : new DriveAdapter(own, options, false, this.recordIds) };
    }
    return this.current.adapter;
  }
}

/** A short, stable fingerprint of the file's text: the phone file's version. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}-${(hash >>> 0).toString(16)}`;
}

/**
 * The phone's own record file, as the device mirror: where a save the cloud
 * refused waits (US-09 AC4), and the copy the app opens with when the cloud
 * cannot be reached. Swift writes it atomically; JavaScriptCore runs on one
 * queue, so nothing writes it between a read here and the write after it.
 */
export class PhoneFileAdapter implements StorageAdapter {
  readonly id = 'file' as const;
  readonly label = 'This iPhone';

  /** The raw text, or null when there is no file. Throws when it cannot be read. */
  private text(): string | null {
    const answer = JSON.parse(__native.phoneRead()) as { text?: string | null; error?: string };
    if (answer.error !== undefined) throw new StorageError(answer.error, undefined, undefined, undefined, undefined, 'refused');
    return answer.text ?? null;
  }

  /** The record as JSON, or null when there is none. `text`: the file as just read,
   *  so a caller that also needs the text crosses the bridge for it once. */
  body(text = this.text()): unknown {
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new StorageError('The record on this iPhone is not valid JSON.', undefined, error, undefined, undefined, 'no-answer');
    }
  }

  async read(fileName: string): Promise<ReadResult> {
    if (fileName !== ROADMAP_FILE_NAME) return { body: null, version: null };
    const text = this.text();
    return { body: this.body(text), version: text === null ? null : fingerprint(text) };
  }

  async write(fileName: string, body: object, expectedVersion: string | null): Promise<WriteResult> {
    if (fileName !== ROADMAP_FILE_NAME) throw new StorageError(`This iPhone keeps only ${ROADMAP_FILE_NAME}.`, undefined, undefined, undefined, undefined, 'refused');
    const now = this.text();
    if ((now === null ? null : fingerprint(now)) !== expectedVersion) throw new ConflictError();
    return { version: this.writeText(JSON.stringify(body)) };
  }

  /** Writes the file now; answers its version, throws when the phone refused. */
  private writeText(text: string): string {
    const error = __native.phoneWrite(text);
    if (error) throw new StorageError(error, undefined, undefined, undefined, undefined, 'refused'); // Swift writes atomically: a failure left the file as it was
    return fingerprint(text);
  }

  /** Merge `file` into the phone's record now, before anything else runs: the
   *  same merge saveRecordInto makes, without its awaits. Throws when the
   *  phone's file cannot be read (it is never written over then) or written. */
  mergeNow(file: RoadmapFile, ctx: { deviceId: string; now: string }): void {
    const body = this.body();
    this.writeText(JSON.stringify(body === null ? file : ROADMAP_DOC.merge(file, ROADMAP_DOC.migrate(body, ctx), ctx)));
  }

  async readDocument(): Promise<Blob> {
    throw new StorageError('The iPhone keeps no documents yet.', undefined, undefined, undefined, undefined, 'refused');
  }
  async writeDocument(): Promise<void> {
    throw new StorageError('The iPhone keeps no documents yet.', undefined, undefined, undefined, undefined, 'refused');
  }
}

type FailureKind = (typeof FAILURE_KINDS)[number];

/** What went wrong, as one word Swift turns into plain words (SyncProblem.swift). */
function failureKind(error: unknown): FailureKind {
  if (error instanceof SignInError) return 'sign-in';
  // A 401 after an upload that may have landed was never retried on a fresh token, so signing
  // in again is not yet known to be needed: the next call refreshes first (S57b).
  if (error instanceof StorageError && error.status === 401) return refreshSkipped(error) ? 'unreachable' : 'sign-in';
  // A 403 is a refusal of access, except Drive's limits, read from the body's
  // reason: a rate or daily limit passes (retry later), a full Drive needs space.
  // Neither is fixed by signing in again.
  // The reason may sit on a cause: Drive wraps a PATCH's refusal ("record update failed.").
  if (error instanceof StorageError && error.status === 403) {
    const said = messages(error);
    // dailyLimitExceededUnreg is a call with no valid credentials, not a passing limit.
    if (/ratelimitexceeded|dailylimitexceeded(?!unreg)/i.test(said)) return 'unreachable';
    if (/storagequotaexceeded/i.test(said)) return 'storage-full';
    return 'sign-in';
  }
  if (dropboxFull(error)) return 'storage-full';
  if (error instanceof SchemaTooNewError) return 'too-new';
  return 'unreachable';
}

/**
 * How a failed save of an erase failed, for cloudEraseHeld (S50b, US-25 AC16i). 'transient' only
 * for a failure known to pass: a network call with no answer (fetch never answered, a timeout,
 * an abort), 408, 429, a 5xx, or Google's rate or daily limit. 'definite': the provider refused
 * (sign in, storage full, a newer schema, any other status) and nothing was written. 'unknown':
 * anything else, a 401 whose refresh was skipped included, and any refusal met after a write that
 * may have landed (a later step's, or an upload's answer outside the refusals: US-25 AC34). Only 'transient' holds a Disconnect,
 * so a failure nobody recognised never traps the person. Not the error's outcome, which says
 * whether a write certainly did not land (write-refusal.ts).
 */
export function eraseFailure(error: unknown): 'transient' | 'definite' | 'unknown' {
  const refused = mayHaveLanded(error) ? 'unknown' : 'definite';
  if (failureKind(error) !== 'unreachable' || (error instanceof StorageError && error.reason === 'reconnect')) return refused;
  if (!(error instanceof StorageError)) return 'unknown';
  const status = error.status;
  if (status === undefined) return noAnswer(error) ? 'transient' : 'unknown';
  if (status === 401) return 'unknown'; // 'unreachable' only when its refresh was skipped (failureKind)
  // A 403 reads 'unreachable' only as Google's rate or daily limit (failureKind).
  return status === 408 || status === 429 || status >= 500 || status === 403 ? 'transient' : refused;
}

/** A network call that got no answer: fetchOrFail's or untilAborted's failure (a request the
 *  native layer failed in a way that may pass, `nativeOutcome`, or an abort or timeout), or a
 *  token refresh Swift said got none (`NO_ANSWER`), found through any rewrap (SyncManager's).
 *  A TypeError the shim's own code threw is no outage. */
function noAnswer(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 8; e = e.cause, depth++) {
    if (NO_ANSWER.has(e)) return true;
    if (!(e instanceof StorageError) || e.status !== undefined) continue;
    const cause = e.cause;
    if (cause instanceof NativeError && nativeOutcome(cause) === 'transient') return true;
    if (cause instanceof Error && (cause.name === 'AbortError' || cause.name === 'TimeoutError')) return true;
  }
  return false;
}

/** The messages of `error` and the errors it wraps, joined. */
function messages(error: unknown): string {
  const said: string[] = [];
  for (let e = error, depth = 0; e instanceof Error && depth < 8; e = e.cause, depth++) said.push(e.message);
  return said.join('\n');
}

/** health-core's full Dropbox (dropbox-rest.ts, US-09 AC35/AC38), by its typed reason (#979). The save
 *  rewraps the error after an earlier write may have landed (sync-manager.ts), so its cause counts too. */
function dropboxFull(error: unknown): boolean {
  const full = (e: unknown) => e instanceof StorageError && e.reason === 'storage-full';
  return full(error) || (error instanceof StorageError && full(error.cause));
}

/** A cloud failure as a door throws it: its kind, and health-core's words for it. */
export function cloudFailure(provider: Provider, error: unknown): CloudFailure {
  const held = heldErase(error);
  return new CloudFailure(failureKind(error), describeStorageFailure(error, `The record in ${LABELS[provider]}`).message, held ? eraseHeldWords(held, LABELS[provider]) : undefined);
}

export function failed(failure: CloudFailure, record: unknown, phase?: 'open'): string {
  const eraseEpoch = failure.reason === 'too-new' ? newerRecord.safeParse(record).data?.meta.eraseEpoch : undefined;
  return JSON.stringify({ kind: failure.reason, detail: failure.message, eraseEpoch, phase, eraseHeldWords: failure.eraseHeldWords });
}
