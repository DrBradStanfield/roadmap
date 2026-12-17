// Cloud sync for the iPhone app (US-25 AC11; ios/architecture.md D2, D4, D5).
// The record lives in the user's Dropbox or Google Drive, the same
// health-roadmap.json the website uses. Everything that decides what is
// written is health-core's: RecordSession (save loop, re-read, merge on
// conflict, erase guard), SyncManager, the REST adapters, the lift on first
// connect and the copy-down on leaving. This file builds the RecordHost the
// phone stands behind (its stores: cloud-adapters.ts) and the session doors
// Swift calls. Web twin: widget-src/src/storage/roadmap-store.ts, the web's
// RecordSession owner.
import { StorageError } from '../../packages/health-core/src/adapter';
import { ChatSession } from '../../packages/health-core/src/chat-session';
import { LiveRefresh } from '../../packages/health-core/src/live-refresh';
import { SchemaTooNewError } from '../../packages/health-core/src/migrate';
import type { RecordHost } from '../../packages/health-core/src/record-host';
import type { RefreshReason } from '../../packages/health-core/src/refresh-pause';
import { ERASE_UNREACHABLE, RecordSession, saveRecordInto } from '../../packages/health-core/src/record-session';
import { copyCloudDown, liftDeviceCopy } from '../../packages/health-core/src/record-transfer';
import type { FileReminderOptIn, RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { toCancel } from '../../packages/health-core/src/reminder-rows';
import { cloudFailure, eraseFailure, failed, PhoneCloudAdapter, PhoneFileAdapter, type CloudNatives, type Provider } from './cloud-adapters';
import { eraseChatText } from './app-doors';
import { movedBloodTests, parseEdit, refused } from './my-data';
import { guardedEdit, refuse, type EditTarget, type Refusal } from './guarded-edit';
import { eraseResult, type CloudChatStep } from './erase-result';
import { eraseFor, readErase } from './owed-erase';
import type { CloudWord } from './cloud-words';
import { checkArgs } from './contract';

declare const __native: CloudNatives;

type CloudHost = Extract<RecordHost, { tier: 'cloud' }> & { store: PhoneCloudAdapter; erase: ReturnType<typeof eraseFor> };

function hostFor(provider: Provider, deviceId: string, phone: PhoneFileAdapter, id: number): CloudHost {
  // The marker generation this session's working copy holds: the one it saw as it
  // read the phone's file, or the one its own commit or failed save set. A marker
  // set after that (a phone edit while the open ran) is never cleared by it.
  let held = 0;
  const erase = eraseFor(provider);
  const store = new PhoneCloudAdapter(provider, id);
  return {
    tier: 'cloud',
    store, erase,
    mirror: {
      adapter: phone,
      verified: (epoch) => erase({ type: 'verified', epoch }),
      pending: {
        get: () => (held = __native.pending('get')) > 0,
        // Raised only from the generation it holds: a set it did not make (a phone
        // edit the session never read) stays unheld, so its marker outlives this session.
        set: () => {
          const before = __native.pending('get');
          const after = __native.pending('set');
          if (before === held || before === 0) held = after;
        },
        // The session clears the marker only when a save has landed and been
        // verified: the one moment the record is in sync (re-check R3), and only
        // the generation it holds.
        // A clear with no save behind it (a stale or unreadable phone copy) drops the erase too:
        // the phone no longer holds a copy that could carry it (owner, 2026-12-13).
        clear: () => {
          if (__native.pending(`clear-if:${held}`) > 0) return;
          erase({ type: 'cleared' });
          __native.notify('synced', '', id);
        },
      },
      // The phone never logs off underneath an open session: Disconnect closes
      // the session first (cloudClose).
      writesStopped: () => false,
      wipe: async () => __native.phoneRemove(),
      opened: () => {},
    },
    // The app keeps no health data outside the record yet (Apple Health samples
    // and notifications join here, D5-D7), so it has nothing to clear.
    clearOffFileData: () => {},
    deviceId: () => deviceId,
    clock,
    timers: {
      set: (run, ms) => setTimeout(run, ms),
      clear: (handle) => clearTimeout(handle as number),
    },
    remoteChanged: () => {
      if (open?.id === id) announce(open);
    },
    failureCause: () => 'other',
    report(error, at) {
      if (at.op !== 'persist') return;
      // session.flush throws a bare SAVE_FAILED: the kind is read here, from the real error.
      erase({ type: 'failed', failure: eraseFailure(error), writes: store.writesOut });
      __native.notify('failed', failed(cloudFailure(provider, error), store.lastRecord), id);
    },
  };
}

export interface Open {
  /** This session's number: Swift acts only on news from the one it shows. */
  id: number;
  provider: Provider;
  host: CloudHost;
  phone: PhoneFileAdapter;
  session: RecordSession;
  live: LiveRefresh;
  visible: boolean;
  /** Edits not yet flushed. A flush with none skips the round trip: the
   *  session's own save runs on its debounce, and its pending marker keeps
   *  anything unsaved for the next session. */
  unflushed: number;
}

export let open: Open | null = null; // read by entry.ts documentOriginal (US-73 AC12); written only here
/** The newest open or close asked for. An open that finishes after a newer
 *  open or a close began is out of date: it closes itself and rejects, so two
 *  opens racing never leave one session orphaned and the other shown. */
let latest = 0;
/** The device id the last open was asked with: an erase owed with no session open is sent under it. */
let device: string | null = null;
/** The engine's clock, every session's (`RecordHost.clock`) and the hold's. */
const clock = { now: () => Date.now() };

/** The record, the erase it is at and the session, as Swift keeps them; eraseEpoch is the
 *  record's own, so the app can tell a new session's record at another erase (lead H200). */
function view(at: { id: number; session: RecordSession }): string {
  const file = at.session.file;
  return JSON.stringify({ record: JSON.stringify(file), erase: at.session.eraseIdentity, session: at.id, eraseEpoch: file.meta.eraseEpoch ?? 0 });
}

/** A re-read or a save brought something in: Swift shows it, and the phone's
 *  copy takes it too, so the app opens with it when the cloud cannot be reached. */
function announce(at: Open): void {
  __native.notify('changed', view(at), at.id);
  keepPhoneCopy(at);
}

/** Merge the working copy into the phone's file. Best effort: the phone's copy
 *  is a convenience while the cloud holds the record; an unreadable phone
 *  file is never written over (saveRecordInto reads first). */
function keepPhoneCopy(at: Open): void {
  void saveRecordInto(at.phone, at.session.file, { deviceId: at.host.deviceId(), now: new Date().toISOString() }).catch(() => {});
}

/**
 * Open the cloud record. `firstConnect`: merge the phone's record up first
 * (health-core's lift, US-09 AC3), so neither side's rows are lost. A lift the
 * cloud refused marks the phone copy pending, and the session merges it in.
 * `mergePhone`: the phone took edits while an earlier open ran; the session
 * merges the phone's file in whatever the marker says (Swift's reopen).
 * A cloud that cannot be read is its cloud failure (the envelope, US-25 AC52); the app then stays on the phone.
 */
export async function cloudOpen(provider: Provider, deviceId: string, firstConnect: boolean, mergePhone: boolean): Promise<string> {
  checkArgs('cloudOpen', arguments);
  // The number is taken before any await, so the order of the calls decides
  // which open wins, never the order their awaits finish in (re-check R2).
  const id = ++latest;
  device = deviceId;
  const superseded = () => id !== latest;
  const previous = open;
  open = null;
  if (previous) await closeAt(previous, false);
  if (superseded()) throw new Error('superseded');
  const phone = new PhoneFileAdapter();
  const host = hostFor(provider, deviceId, phone, id);
  if (firstConnect) {
    try {
      await liftDeviceCopy(host);
    } catch {
      /* the pending marker is set; the session below merges the phone copy in */
    }
    if (superseded()) throw new Error('superseded');
  }
  if (mergePhone) host.mirror.pending.set();
  // A pending phone copy is merged in by the session's open and saved on its
  // debounce; counted here so a flush on going to the background sends it too.
  const waiting = host.mirror.pending.get();
  let session: RecordSession;
  try {
    session = await RecordSession.open(host);
  } catch (error) {
    if (!superseded()) host.erase({ type: 'failed', failure: eraseFailure(error), writes: host.store.writesOut });
    // The envelope answers it as cloud, its reason the kind (SyncProblem.swift, US-25 AC52).
    const failure = cloudFailure(provider, error);
    if (!superseded() && failure.reason === 'too-new') {
      __native.notify('failed', failed(failure, host.store.lastRecord, 'open'), id);
    }
    throw failure;
  }
  const at: Open = { id, provider, host, phone, session, live: null!, visible: true, unflushed: waiting ? 1 : 0 };
  at.live = new LiveRefresh(session, host, { reread: () => reread(at), isVisible: () => at.visible });
  if (superseded()) {
    // A newer open or a close began while this one read: this one gives way.
    // Its save, if the open merged a pending phone copy, still settles.
    await session.flush().catch(() => {});
    throw new Error('superseded');
  }
  open = at;
  at.live.start();
  // US-66 AC14: the open moved blood tests into one table, against the bytes the
  // cloud holds: written once, as an edit is. A save the cloud refuses waits on
  // the phone, and the next open, reading the old bytes again, writes it again.
  if (movedBloodTests(host.store.lastRecord, session.file)) commit(at, session.file, session.eraseIdentity, new Date().toISOString());
  keepPhoneCopy(at);
  return view(at);
}

export const NOT_OPEN = 'The cloud record is not open.';
export const ERASED = 'Your record was erased on another device, so this was not saved.';

/** Take `next` as the session's working copy: on the phone first, marked for the
 *  cloud, then `RecordSession.edit` with the erase the screen showed. A phone that
 *  cannot keep it refuses it, and nothing changes (US-09 AC4). Answers the
 *  refusal, or null when it was taken. */
export function commit(at: Open, next: RoadmapFile, erase: string, nowIso: string): Refusal | null {
  at.host.mirror.pending.set();
  try {
    at.phone.mergeNow(next, { deviceId: at.host.deviceId(), now: nowIso });
  } catch (error) {
    return refuse('phone-write', `This iPhone could not save it, so nothing changed. ${(error as Error).message}`);
  }
  at.session.edit(() => next, erase);
  at.unflushed += 1;
  return null;
}

/**
 * One edit, through the session (D4): the engine's write rule on the
 * working copy, then `RecordSession.edit` with the erase the screen showed, so
 * it is saved by the save loop, merged on a conflict, and refused if an erase
 * from another device has arrived since. The phone's copy and its pending
 * marker are written first, so an edit that has not reached the cloud yet
 * survives the app being closed (US-09 AC4). A refusal is thrown.
 */
export function cloudEdit(editJson: string, erase: string, shownUnits: string, nowIso: string, unitsJson?: string, shownLpaUnit?: string): string {
  checkArgs('cloudEdit', arguments);
  const read = parseEdit(editJson);
  if (!read.ok) refused(read);
  const at = open;
  if (!at) refused(refuse('not-open', NOT_OPEN));
  const outcome = guardedEdit(cloudTarget(at, erase, nowIso), read.edit, { units: shownUnits, lpaUnit: shownLpaUnit, choicesJson: unitsJson }, nowIso);
  if (!outcome.ok) refused(outcome);
  return JSON.stringify(outcome);
}

/** The open session as an edit's target (guarded-edit.ts), at the erase the screen showed. */
function cloudTarget(at: Open, erase: string, nowIso: string): EditTarget {
  return {
    get file() { return at.session.file; },
    stale: () => (at.session.refuses(erase) ? refuse('erased', `${ERASED} Close this and enter the value again.`) : null),
    commit: (next) => commit(at, next, erase, nowIso),
    answer: () => ({ record: JSON.stringify(at.session.file), erase: at.session.eraseIdentity }),
  };
}

/**
 * "Delete all my data" with a cloud open (US-25 AC16, US-11): health-core's
 * RecordSession.deleteAllData, the web's order and guard. The cloud record is
 * read first; one that cannot be read refuses, and nothing changes anywhere,
 * the chat history included. Then the chat tombstones, in that step so they
 * land before the record goes up (Codex R3): the chat-history.json the website
 * saved in the cloud (`cloudChatErased`), then the phone's own file, written by
 * Swift's `keepChat` (`chatErased`; it answers '' or why not). Then the erased record, by a
 * higher eraseEpoch: the file stays in the cloud with the erase in it, so other
 * devices take it in (US-11 AC6). The app's own reminders follow the epoch
 * (ReminderScheduler). The email reminders the record had opted into are named
 * in `cancel`, their tokens, only when the erase stands (landed, or held for a
 * retry, as the web's): the app asks the server once to stop them (US-25 AC16c).
 *
 * `erased`: the working copy is now the erased record, written or not. When
 * the write failed, the session mirrored it onto the phone, marked pending,
 * and the next flush or open sends it: the screen shows it, and the app says
 * the cloud still has to take it. When the cloud refused the write outright
 * and that mirror write failed too, the session put its copy back: `erased` is false and nothing changed but the
 * chat step (lead S57). On success the session wiped the pre-erase
 * mirror; the erased record goes in its place, so an offline launch opens on it
 * (keepErasedOnPhone: when that write fails, it tries again to remove this phone's copy).
 */
export async function cloudErase(historyText: string | null, nowIso: string, keepChat?: (text: string) => string): Promise<string> {
  checkArgs('cloudErase', arguments);
  const at = open;
  if (!at) return eraseResult({ success: false, reason: 'unreachable', error: ERASE_UNREACHABLE, chatErased: false }, null, null, null, false);
  const before = at.session.eraseIdentity;
  if (at.host.erase().kind === 'none') at.host.store.writesOut = 0;
  let chatHistory: string | null = null;
  let cloudChat: CloudChatStep = null;
  // Only the phone's own write of its erased chat file (keepChat asked, and true) names its chat in the words.
  let phoneChatWritten = false;
  // The erase's observed opt-in rows and the copy that took its write (US-11 AC15); the last call wins.
  let seen: [FileReminderOptIn | undefined, FileReminderOptIn | undefined] = [undefined, undefined];
  const result = await at.session.deleteAllData({
    reminders: (observed, landed) => { seen = [observed, landed]; },
    chat: async () => ({
      eraseAll: async () => {
        // The cloud's chat-history.json, as the web erases it: through ChatSession
        // on the same host. Best effort and reported on its own: a file the app
        // cannot read (corrupt, or a newer website's schema) must never block the
        // phone's chat erase, on this try or a retry (adversary R1).
        try {
          await (await ChatSession.open(at.host)).eraseAll();
          cloudChat = 'erased';
        } catch (error) {
          // Why, so the words fit (adversary M1): a file the app cannot read will
          // not mend on a retry; a provider that did not answer may.
          cloudChat = unreadable(error) ? 'unread' : 'unreached';
        }
        chatHistory = await eraseChatText(historyText, nowIso, at.host.deviceId());
        const refused = chatHistory === null ? '' : keepChat?.(chatHistory);
        if (refused) throw new Error(refused);
        phoneChatWritten = chatHistory !== null && keepChat !== undefined;
      },
    }),
  });
  const erased = at.session.eraseIdentity !== before;
  if (result.success) {
    await keepErasedOnPhone(at, nowIso);
    at.unflushed = 0;
  } else if (erased) {
    at.unflushed += 1; // the background flush retries it
    at.host.erase({ type: 'unsent', provider: at.provider, epoch: at.session.file.meta.eraseEpoch ?? 0,
      since: at.host.clock.now(), writes: at.host.store.writesOut });
  }
  // A refused erase cancels nothing (US-11 AC4c); one that stands cancels what it saw, never live consent.
  const cancel = erased ? toCancel(seen[0], [seen[1], at.session.file.reminderOptIn]).map((row) => row.token) : [];
  return eraseResult(result, cloudChat, chatHistory, erased ? view(at) : null, phoneChatWritten, cancel);
}

/** The erased record onto the phone, in place of the mirror the session removed
 *  (lead S54). One retry; when both writes fail, remove the phone's file again,
 *  so a relaunch never opens on a pre-erase copy a first remove left behind.
 *  A copy that outlives both removes is the S54 residual (its words: lead S61). */
async function keepErasedOnPhone(at: Open, now: string): Promise<void> {
  const write = () => saveRecordInto(at.phone, at.session.file, { deviceId: at.host.deviceId(), now });
  await write().catch(write).catch(() => __native.phoneRemove());
}

/** A file read but not understood: not JSON, or a newer schema than this engine's. */
function unreadable(error: unknown): boolean {
  return error instanceof SchemaTooNewError || (error instanceof StorageError && error.cause instanceof SyntaxError);
}

/** The app came to the foreground: re-read (US-34), and retry a refused save. */
export function cloudVisible(): string {
  checkArgs('cloudVisible', arguments);
  if (!open) return '';
  open.visible = true;
  open.live.visible();
  open.session.flushSync();
  return '';
}

/** The app left the screen: stop re-reading until it comes back. */
export function cloudHidden(): string {
  checkArgs('cloudHidden', arguments);
  if (!open) return '';
  open.visible = false;
  open.live.hidden();
  return '';
}

/** Re-read now ("Sync now"): answers 'changed' or 'same'. A pressed read skips the five-second
 *  pause (lead H31). A failure throws its kind, as an open does: the envelope's cloud failure. */
export async function cloudRefresh(): Promise<CloudWord<'cloudRefresh'>> {
  checkArgs('cloudRefresh', arguments);
  if (!open) return 'same';
  return (await reread(open, 'pressed')) ? 'changed' : 'same';
}

/** Every re-read, asked for or on the minute, tells Swift how it went: a
 *  revoked grant must show "Sign in again" even when no save is waiting, and a
 *  re-read that works clears a passing failure. */
async function reread(at: Open, reason: RefreshReason = 'automatic'): Promise<boolean> {
  // A save that failed is retried first; while it waits the session does not
  // re-read (its working copy is ahead of the cloud).
  at.session.flushSync();
  try {
    const before = at.host.store.lastRecord;
    const changed = await at.session.refreshFromRemote(reason); // Sync now skips the pause (H31)
    // "Synced" only when nothing waits on the phone: the session clears the
    // pending marker when a save lands, and never before (review F1).
    // A skipped poll also answers false. Only a fresh record can resume reminders.
    if (!__native.pending('get')) __native.notify('synced', before !== at.host.store.lastRecord ? 'read' : '', at.id);
    return changed;
  } catch (error) {
    const failure = cloudFailure(at.provider, error);
    __native.notify('failed', failed(failure, at.host.store.lastRecord), at.id);
    throw failure;
  }
}

/** Save what is waiting, now (the app is going to the background). */
export async function cloudFlush(): Promise<CloudWord<'cloudFlush'>> {
  checkArgs('cloudFlush', arguments);
  return open?.unflushed ? flush(open) : 'saved';
}

/**
 * Is an erase made here still unsent over a failure that may pass (S50b, US-25 AC16i)? With a
 * session open it flushes first, always waiting on the session, so a save already in flight is
 * joined and a retry that lands answers 'none'. With none open, it reads the erase the pending
 * marker keeps for the connected account (owed-erase.ts). A refusal once a write may have landed
 * reads 'unknown' (AC34). A transient failure 24 hours or more after the first failed send
 * answers 'expired' (holdsStill), and the Disconnect goes ahead as before.
 * With none open and an erase owed, it first tries to send the phone's copy (`sendOwed`).
 */
export async function eraseHeld(): Promise<CloudWord<'cloudEraseHeld'>> {
  const at = open;
  if (at) {
    if (at.host.erase().kind === 'none') return 'none';
    await flush(at);
  } else {
    await sendOwed();
  }
  const held = at ? at.host.erase() : readErase();
  if (held.kind === 'none') return 'none';
  if (held.failure === 'definite' && held.delivery === 'possible') return 'unknown';
  return held.failure === 'transient' && !holdsStill(held.since, clock.now()) ? 'expired' : held.failure;
}

/** With no session open (a relaunch whose open failed), an owed erase is sent as a first connect's
 *  lift sends the phone's copy: merged into the cloud and verified, which releases it; a failure
 *  is kept as a session's would be. Session 0, whose news Swift never shows. */
async function sendOwed(): Promise<void> {
  const owed = readErase();
  if (owed.kind === 'none' || device === null) return;
  const host = hostFor(owed.provider, device, new PhoneFileAdapter(), 0);
  try {
    await liftDeviceCopy(host);
  } catch (error) {
    host.erase({ type: 'failed', failure: eraseFailure(error), writes: host.store.writesOut });
  }
}

/** How long an unsent erase holds Disconnect, from its first failed send (owner, 2026-11-14). */
export const HOLD_MS = 24 * 60 * 60 * 1000;

/** The bound, by time only: true while `now` is under 24 hours after `since`. Exactly 24 hours no
 *  longer holds. A clock set backwards (a negative age) counts as within the bound. */
export function holdsStill(since: number, now: number): boolean {
  return now - since < HOLD_MS;
}

async function flush(at: Open): Promise<CloudWord<'cloudFlush'>> {
  const edits = at.unflushed;
  at.unflushed = 0;
  try {
    await at.session.flush();
    return 'saved';
  } catch {
    // Refused: the session has mirrored it onto the phone. Still unflushed.
    at.unflushed += edits;
    return 'failed';
  }
}

/**
 * Close the session. With `copyDown` (Disconnect), the cloud record is merged
 * down into the phone's file first (health-core's copyCloudDown, US-09 AC2),
 * so the phone goes back to a record that holds everything. A cloud that
 * cannot be read leaves the phone's own copy, which already holds every edit
 * made here: answers 'unreachable'. The cloud file is never written.
 */
export async function cloudClose(copyDown: boolean): Promise<CloudWord<'cloudClose'>> {
  checkArgs('cloudClose', arguments);
  latest += 1; // an open still reading gives way (see `latest`)
  const at = open;
  if (!at) return 'none';
  open = null;
  return closeAt(at, copyDown);
}

async function closeAt(at: Open, copyDown: boolean): Promise<CloudWord<'cloudClose'>> {
  if (open === at) open = null;
  at.live.stop();
  if (at.unflushed) await flush(at);
  if (!copyDown) return 'closed';
  try {
    await copyCloudDown(at.host);
    return 'copied';
  } catch {
    return 'unreachable';
  }
}
