/**
 * What a client gives the record engine: where the record lives and the
 * device capabilities around it (ios/architecture.md D4). The web widget
 * builds one from localStorage and its cloud adapters
 * (widget-src/src/storage/web-record-host.ts); the iPhone app will build one
 * from its container file and Dropbox or Drive. No DOM and no Node here.
 */
import { httpStatusTag, StorageError, type ReadResult, type StorageAdapter, type WriteResult } from './adapter';
import { eraseIdentityOf } from './erase-identity';
import type { AppleHealthEraseOutcome } from './erase-outcome';
import { mergeFiles } from './merge';
import { ROADMAP_DOC } from './roadmap-doc';
import type { RoadmapFile } from './roadmap-file';
import type { HeldCause } from './erase-held';
import type { SaveStatus } from './save-state';
import type { SaveRetry } from './save-retry-words';
import type { SyncContext } from './sync-manager';

/** What failed, in a host's `report`. */
export type RecordFailureOp = 'persist' | 'pre-erase' | 'chat-erase' | 'clear-off-file' | 'after-save' | 'mirror-write';

/** What `remoteChanged` tells the page: the erase a merge brought in, if any (US-16 AC2a). */
export interface RemoteChange { erase: string | null }

/** Two changes taken in before the page hears of them (a save loop's passes),
 *  as one: a later change that brings no erase keeps the earlier one's. */
export function laterChange(prior: RemoteChange | null, next: RemoteChange | null): RemoteChange | null {
  return next ? { erase: next.erase ?? prior?.erase ?? null } : prior;
}

/** Tell the page of a change taken in, when there is one. */
export function announce(host: RecordHost, change: RemoteChange | null): void {
  if (change) host.remoteChanged(change);
}

/** What a status line shows of the save: its status, whether a due retry
 *  of a failed save can mend it (`RecordSession.retryCanHelp`, US-09 AC30), and
 *  the held erase's cause (`RecordSession.eraseHeld`, US-10 AC23). */
export interface SaveTold { status: SaveStatus; retry: boolean; eraseHeld: HeldCause | null }

/** Tell the host a save status, or whether a retry can help, it was not told last (US-09
 *  AC30); answer what is now told. A callback that throws never stops the
 *  save: the change stays untold, and the next change tells it again. */
export function tellSaveStatus(host: RecordHost, told: SaveTold, now: SaveTold): SaveTold {
  if (now.status === told.status && now.retry === told.retry && now.eraseHeld === told.eraseHeld) return told;
  try {
    host.saveStatusChanged?.(now.status, now.retry);
    return now;
  } catch {
    return told;
  }
}

/** What a failed save is reported under: its cause, and the grant it met. */
export interface SaveReportKey { cause: string; grant: string }

/** A failed save is reported once per cause and grant until a save lands
 *  (US-09 AC58): the same cause under the same grant as the last report repeats
 *  it; a new cause or a new grant reports again, and a landed save clears
 *  `previous` (the session's). Every retry, hide and edit after a refusal meets
 *  the same refusal, so without this each one would report. */
export function shouldReport(previous: SaveReportKey | null, now: SaveReportKey): boolean {
  return previous === null || previous.cause !== now.cause || previous.grant !== now.grant;
}

/** Report a failed save (`persist`) under `grant` (one session holds one: a
 *  reconnect opens a new page); answer the key it was reported under. Only the
 *  device tier names its refusal as a tag (6M): a cloud failure's cause is the
 *  transport, which the host's report already classifies, and its key reads the
 *  typed reason and outcome and the status's closed-list tag. A device kind includes what the error wrapped:
 *  `other` pools refusals the browser did not name, and the host tells them
 *  apart by it. */
export function reportSaveFailure(host: RecordHost, error: unknown, previous: SaveReportKey | null, grant: string): SaveReportKey {
  const tag = host.tier === 'device' ? host.failureCause(error) : undefined;
  const wrapped = error instanceof Error ? (error as { cause?: unknown }).cause : undefined;
  const typed = error instanceof StorageError ? `${error.reason ?? ''}/${error.outcome}/${httpStatusTag(error)}` : '';
  const key = { cause: `${error instanceof Error ? error.name : ''}/${tag ?? typed}/${wrapped instanceof Error ? wrapped.name : ''}`, grant };
  host.report(error, { op: 'persist', cause: tag, repeat: !shouldReport(previous, key) });
  return key;
}

/**
 * Clear this device's off-file health data for the erase `after` is at
 * (US-11 AC1, AC6): each entry written under an earlier erase, sparing only
 * the stored originals of documents that outlive it (US-09 AC20, AC23): those
 * live in `after`, and those live in the device's own record copy once the
 * erase is applied to it, so an original the erase listed goes even where a
 * stale device copy still names it. A device copy that cannot be read names
 * nothing. `shown`: the erase the page shows, null until it says. Throws what
 * the host's clear throws. What the host clears is its call: a tab not on the
 * record this device has chosen clears nothing stored (`ownsOffFileData`).
 */
export function clearOffFile(host: RecordHost, after: RoadmapFile, ctx: SyncContext, shown: string | null): void {
  let kept = after;
  try {
    const body = host.ownsOffFileData?.() !== false ? host.deviceRecord?.() : null; // a non-owner reads no device record
    if (body != null) kept = mergeFiles(after, ROADMAP_DOC.migrate(body, ctx), ctx);
  } catch {
    /* unreadable: it names nothing */
  }
  host.clearOffFileData(new Set(kept.documents.filter((d) => !d.deleted && d.fileRef).map((d) => d.fileRef)), eraseIdentityOf(after), shown);
}

/** A store that reads and writes synchronously (localStorage, a local file).
 *  Lets a page's last-ditch save land before the page goes (US-10 AC5), and a
 *  returning page skip a re-read when nothing moved (US-34 AC6). */
export interface SyncStorage {
  readSync(fileName: string): ReadResult;
  /** readSync, but a store that cannot be read throws instead of reading as
   *  no file (S69 R2). A SyncStorage without it must have a strict readSync;
   *  the only other one, ios/engine/app-doors.ts:42, is never a mirror. */
  readSyncStrict?(fileName: string): ReadResult;
  writeSync(fileName: string, body: object, expectedVersion: string | null): WriteResult;
  /** The file's stored revision; null when there is none. */
  revision(fileName: string): string | null;
  /** Remove the file, only at `expectedVersion` (ConflictError otherwise), so
   *  another page's write since stays (US-06 AC13). */
  removeSync?(fileName: string, expectedVersion: string | null): void;
}

/** On a cloud: the copy on this device that holds a save the cloud refused,
 *  and the marker that says it is there (US-09 AC4). */
export interface DeviceMirror {
  adapter: StorageAdapter;
  /** The device copy's synchronous path, when it has one (localStorage on the
   *  web): a page going away writes its unsaved changes there at once, since
   *  it cannot wait for the cloud save (US-06 AC13). */
  sync?: SyncStorage;
  /** Each cloud save's read-back, including a pass followed by more edits. */
  verified?(epoch: number): void;
  pending: { get(): boolean; set(): void; clear(): void };
  /** The device copy's revision a connect's lift uploaded ('' for none), kept
   *  until the new cloud's first session opens (US-06 AC13, #974). Absent: no
   *  lift is recorded (the iPhone). */
  lifted?: { get(): string | null; set(revision: string): void; clear(): void };
  /** True once this device has logged off: no write may recreate the record
   *  here (US-09 AC2c). */
  writesStopped(): boolean;
  /** True while this browser still uses this cloud, so the device copy is
   *  still its mirror: false once another tab has switched to "This device"
   *  or another cloud (US-09 AC2), and then a page going away writes nothing
   *  there. Absent: never known, so an erase taken in removes no device copy,
   *  and a page going away still writes it (US-06 AC13). */
  stillChosen?(): boolean;
  /** Remove the device copy and what sits beside it, after an erase has
   *  reached the cloud (US-11). */
  wipe(): Promise<void>;
  /** The cloud record has loaded: from now on this device's log-off, made in
   *  another page, stops writes here too (US-09 AC2c), and so does one heard
   *  while it loaded (AC2h). Not before: a load that fails falls back to the
   *  device, whose copy is then its only store. */
  opened(): void;
}

interface HostBase {
  account?(): string | null;
  store: StorageAdapter;
  /** Health data this device keeps outside the record (drafts, kept answers,
   *  stored originals), each stored with the erase it was written under, and
   *  cleared for an erase made here (US-11 AC1) or taken in from another
   *  device (AC6): every entry written under an erase earlier than `erase`
   *  (an identity, `eraseIdentityOf`) goes, except the stored originals of
   *  `keepOriginals`, the engine's call (`RecordSession.clearOffFileData`).
   *  Run at each open, save, re-read and erase. A host whose tab does not own
   *  that data (`ownsOffFileData`) clears none of it. Any tab drops what its
   *  screen holds when `erase` is later than `shown`, the erase the page shows
   *  (null until the page says: a page still loading holds only what was typed
   *  after). Throws when the owner's clear cannot say every entry it meant to
   *  remove is gone. */
  clearOffFileData(keepOriginals: ReadonlySet<string>, erase: string, shown: string | null): void;
  /** At a session's open: entries stored before they carried their erase
   *  take one: the erase the host kept as cleared for, or else `erase`, the
   *  record's (US-11 AC6). Absent where there are none (the iPhone). Never throws. */
  adoptLegacyOffFile?(erase: string): void;
  /** True while this tab's record is the one this device has chosen, and no
   *  log-off came on this device since the tab loaded, so the off-file data is its own to clear, and an erase its own to make: another
   *  tab's erase is refused first (US-11 AC6). Read at each clear and erase. Leave
   *  it out when the device has one record (the iPhone): it always owns. */
  ownsOffFileData?(): boolean;
  /** The raw body of the record copy this device keeps beside the session's
   *  store (on the web, the localStorage record a guest or on-device fallback
   *  tab writes), read synchronously; null when there is none. May throw when
   *  the bytes cannot be read. Leave it out when the host has no such copy. */
  deviceRecord?(): unknown;
  /** The store's own change signal (US-34): call `onChange` when the record
   *  may have changed elsewhere; answer the stop. Leave it out when the
   *  store has none, and the live re-read polls instead. */
  watch?(onChange: () => void): () => void;
  /** This device's id, for the merge's `lastDeviceId`. Read once, at open. */
  deviceId(): string;
  /** Read at each use, never captured, so a test's fake clock applies. */
  clock: { now(): number };
  /** The engine's only timers (JavaScriptCore has none of its own). Called at
   *  each use, never captured, so a test's fake timers apply. */
  timers: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
  /** A re-read or a save brought in something a person would see (US-34).
   *  `erase`: the erase identity it moved the record to, when it carried
   *  another writer's erase; null for any other change. */
  remoteChanged(change: RemoteChange): void;
  /** The save status a status line shows changed, or whether a due retry of
   *  a failed save can mend it (`retry`, US-09 AC30); told once per change, once
   *  the session holds it. Leave it out when nothing shows it. */
  saveStatusChanged?(status: SaveStatus, retry: boolean): void;
  /** A retry of a failed save (LiveRefresh, US-09 AC30) started a pass, and
   *  ended so: once per such retry, its trigger and outcome only. Leave it out
   *  when the client counts nothing (the iPhone engine has no product events). */
  saveRetried?(retry: SaveRetry): void;
  /** Why a device store refused a write, as one word from a closed set
   *  ('other' when it cannot say). Asked only on the device tier. */
  failureCause(error: unknown): string;
  /** Something the user cannot fix failed and must still be seen: a save
   *  (`persist`), or a best-effort erase step (`pre-erase`, the caller's
   *  server teardown; `chat-erase`, the chat history's tombstones), the
   *  off-file clear an erase taken in owes (`clear-off-file`, retried in this
   *  session until it lands), a throw after a save's write landed (`after-save`), or a
   *  cloud page's departure write to the device copy (`mirror-write`). `repeat`:
   *  a failed save's cause under this grant (`shouldReport`), this erase's failed clear, or a departure
   *  write, was already reported this session. Gets the error and closed tags only, never
   *  record content. */
  report(error: unknown, at: { op: RecordFailureOp; cause?: string; repeat: boolean }): void;
}

/**
 * `device`: the store is the record's only copy (localStorage on the web, the
 * app's container file on the phone). An unreadable stored record does not
 * block an erase there, and a failed save has nowhere else to go.
 * `cloud`: the record lives in the user's cloud, with a device mirror behind
 * it for a save the cloud refused.
 */
export type RecordHost =
  | (HostBase & {
      tier: 'device';
      /** The store's synchronous path: required, because the device copy is
       *  the record's only one and must land before the page goes. */
      sync: SyncStorage;
      /** After an erase: clear the other record files here (chat history) and
       *  move the erase fence, so no stale writer brings them back (US-11). */
      clearNamedFiles(): void;
      /** The content-free marker `clearNamedFiles` moves: a chat session
       *  that sees it move drops its pre-erase copy (US-11 AC3b). */
      eraseFence(): string | null;
      /** True while this page may read and write this device's health files; read at each use, and left out means open (the iPhone), as with ownsOffFileData. */
      deviceFilesOpen?(): boolean;
    })
  | (HostBase & { tier: 'cloud'; mirror: DeviceMirror; eraseRetryWords?(cloud: string): string; sync?: never; eraseAppleHealth?(identity: string): Promise<AppleHealthEraseOutcome> });

/**
 * At a session's open: a device copy written after the connect's lift read it
 * (another tab's departure, US-06 AC13) is marked for this session to take in,
 * whatever became of the shared marker meanwhile: an old-cloud tab's save may
 * have cleared it (#974). Once the new cloud is remembered, no old-cloud tab
 * clears the marker again (releaseMarkerSession, record-session-mirror.ts). Only a session on the
 * remembered cloud reads the record, and then it goes.
 */
export function liftMissed(mirror: DeviceMirror, copyRevision: string | null | undefined): boolean {
  const lifted = mirror.lifted?.get();
  if (lifted == null || !mirror.stillChosen?.()) return false; // an old-cloud page leaves it
  mirror.lifted!.clear();
  if ((copyRevision ?? '') === lifted) return false;
  mirror.pending.set();
  return true;
}

export function contextOf(host: Pick<RecordHost, 'deviceId' | 'clock'>): SyncContext {
  return { deviceId: host.deviceId(), now: new Date(host.clock.now()).toISOString() };
}
