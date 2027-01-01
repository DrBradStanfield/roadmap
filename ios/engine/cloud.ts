import { StorageError } from '../../packages/health-core/src/adapter';
import { eraseAppleHealth } from '../../packages/health-core/src/apple-health-erase';
import { ChatSession } from '../../packages/health-core/src/chat-session';
import { heldWord } from '../../packages/health-core/src/cloud-leave';
import { APPLE_HEALTH_WARNING } from '../../packages/health-core/src/erase-outcome';
import { LiveRefresh } from '../../packages/health-core/src/live-refresh';
import { SchemaTooNewError } from '../../packages/health-core/src/migrate';
import type { RecordHost } from '../../packages/health-core/src/record-host';
import type { RefreshReason } from '../../packages/health-core/src/refresh-pause';
import { ERASE_UNREACHABLE, RecordSession, saveRecordInto } from '../../packages/health-core/src/record-session';
import { copyCloudDown, type JoinRule, liftDeviceCopy } from '../../packages/health-core/src/record-transfer';
import type { FileReminderOptIn, RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { toCancel } from '../../packages/health-core/src/reminder-rows';
import { cloudFailure, eraseFailure, failed, PhoneCloudAdapter, PhoneFileAdapter, type CloudNatives, type Provider } from './cloud-adapters';
import { eraseChatText } from './app-doors';
import { movedBloodTests, parseEdit, refused } from './my-data';
import { guardedEdit, refuse, type EditTarget, type Refusal } from './guarded-edit';
import { eraseResult, type CloudChatStep } from './erase-result';
import { certainlyRefused, eraseFor, readErase } from './owed-erase';
import type { CloudWord } from './cloud-words';
import { phonePlatform, ThisPhone } from './place';
import { checkArgs } from './contract';
import { inboxChanged, closeInbox, dropInboxBefore, inboxAccount } from './inbox-device';

declare const __native: CloudNatives;

type CloudHost = Extract<RecordHost, { tier: 'cloud' }> & { store: PhoneCloudAdapter; erase: ReturnType<typeof eraseFor> };

/** The stores that may still send: the open session's, one still opening, and an owed erase's. */
const sending = new Set<PhoneCloudAdapter>();
function end(store: PhoneCloudAdapter): void {
  store.end();
  sending.delete(store);
}

function hostFor(provider: Provider, deviceId: string, phone: PhoneFileAdapter, id: number): CloudHost {
  // Pending marker generation held by this session.
  let held = 0;
  const erase = eraseFor(provider);
  const store = new PhoneCloudAdapter(provider, id);
  sending.add(store);
  return {
    tier: 'cloud',
    account: () => (provider === 'dropbox' ? inboxAccount() : null),
    store, erase,
    mirror: {
      adapter: phone,
      verified: (epoch) => erase({ type: 'verified', epoch }),
      pending: {
        get: () => (held = __native.pending('get')) > 0,
        // Never claim a newer marker from a phone edit this session hasn't read.
        set: () => {
          const before = __native.pending('get');
          const after = __native.pending('set');
          if (before === held || before === 0) held = after;
        },
        // Clear only the held generation after verification or when dropping a stale or unreadable copy.
        clear: () => {
          if (__native.pending(`clear-if:${held}`) > 0) return;
          // Clearing a stale copy without a save drops its erase too.
          erase({ type: 'cleared' });
          __native.notify('synced', '', id);
        },
      },
      // Caller must close the session via cloudClose before disconnecting.
      writesStopped: () => false,
      wipe: async () => __native.phoneRemove(),
      opened: () => {},
    },
    clearOffFileData: (_keep, at) => dropInboxBefore(at),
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
      // session.flush throws a bare SAVE_FAILED. Classify the real error here.
      erase({ type: 'failed', failure: eraseFailure(error), writes: store.writesOut });
      __native.notify('failed', failed(cloudFailure(provider, error), store.lastRecord), id);
    },
  };
}

export interface Open {
  // Swift acts only on notifications from the session it shows.
  id: number;
  provider: Provider;
  host: CloudHost;
  phone: PhoneFileAdapter;
  session: RecordSession;
  live: LiveRefresh;
  visible: boolean;
  // Edits still owed a flush, including pending phone merges.
  unflushed: number;
}

export let open: Open | null = null; // Read-only outside this module.
/** How often the app has gone to the background, so a slow request can tell it was frozen. */
export let hides = 0;
let latest = 0;
// Device id for sending an owed erase without an open session.
let device: string | null = null;
const clock = { now: () => Date.now() };

function view(at: { id: number; session: RecordSession }): string {
  // Use the record's own eraseEpoch to detect erases across sessions.
  const file = at.session.file;
  return JSON.stringify({ record: JSON.stringify(file), erase: at.session.eraseIdentity, session: at.id, eraseEpoch: file.meta.eraseEpoch ?? 0 });
}

/** An edit the engine made by itself: Swift has no answer to read it from. */
export function showRecord(at: Open): void {
  __native.notify('changed', view(at), at.id);
}

function announce(at: Open): void {
  inboxChanged();
  showRecord(at);
  keepPhoneCopy(at);
}

// The phone copy is best effort. Never overwrite an unreadable file.
function keepPhoneCopy(at: Open): void {
  void saveRecordInto(at.phone, at.session.file, { deviceId: at.host.deviceId(), now: new Date().toISOString() }).catch(() => {});
}

export async function cloudOpen(provider: Provider, deviceId: string, firstConnect: boolean, mergePhone: boolean, sameRecordOnly?: boolean, joinRule?: JoinRule): Promise<string> {
  checkArgs('cloudOpen', arguments);
  // Take the id before any await so the latest call wins.
  const id = ++latest;
  device = deviceId;
  const superseded = () => id !== latest;
  const previous = open;
  open = null;
  if (previous) {
    closeInbox();
    await closeAt(previous, false);
  }
  if (superseded()) throw new Error('superseded');
  const phone = new PhoneFileAdapter();
  const host = hostFor(provider, deviceId, phone, id);
  const openFailure = (error: unknown): Error => {
    end(host.store);
    if (superseded()) return new Error('superseded');
    host.erase({ type: 'failed', failure: eraseFailure(error), writes: host.store.writesOut });
    const failure = cloudFailure(provider, error);
    if (failure.reason === 'too-new') {
      __native.notify('failed', failed(failure, host.store.lastRecord, 'open'), id);
    }
    return failure;
  };
  if (firstConnect) {
    const rule = joinRule ?? (sameRecordOnly ? 'same-record' : 'merge');
    try {
      await liftDeviceCopy(host, rule);
    } catch (error) {
      // The session below merges a pending phone copy without checking whose record it is.
      if (rule !== 'merge') throw openFailure(error);
    }
    if (superseded()) {
      end(host.store);
      throw new Error('superseded');
    }
  }
  // Force a merge if the phone took edits while an earlier open ran.
  if (mergePhone) host.mirror.pending.set();
  // Count a pending phone copy as unflushed so a background flush sends it.
  const waiting = host.mirror.pending.get();
  let session: RecordSession;
  try {
    session = await RecordSession.open(host);
  } catch (error) {
    throw openFailure(error);
  }
  const at: Open = { id, provider, host, phone, session, live: null!, visible: true, unflushed: waiting ? 1 : 0 };
  at.live = new LiveRefresh(session, host, { reread: () => reread(at), isVisible: () => at.visible });
  if (superseded()) {
    // Try to flush any pending phone merge before rejecting.
    await session.flush().catch(() => {});
    end(host.store);
    throw new Error('superseded');
  }
  open = at;
  at.live.start();
  // If the cloud still holds the old blood test rows, save the migration as an edit.
  if (movedBloodTests(host.store.lastRecord, session.file)) commit(at, session.file, session.eraseIdentity, new Date().toISOString());
  keepPhoneCopy(at);
  return view(at);
}

export const NOT_OPEN = 'The cloud record is not open.';
export const ERASED = 'Your record was erased on another device, so this was not saved.';

// Use the erase the screen showed. Save on the phone with the pending marker
// so an unsynced edit survives the app closing.
export function commit(at: Open, next: RoadmapFile, erase: string, nowIso: string): Refusal | null {
  at.host.mirror.pending.set();
  try {
    at.phone.mergeNow(next, { deviceId: at.host.deviceId(), now: nowIso });
  } catch (error) {
    return refuse('phone-write', `${ThisPhone()} could not save it, so nothing changed. ${(error as Error).message}`);
  }
  at.session.edit(() => next, erase);
  at.unflushed += 1;
  return null;
}

export function cloudEdit(editJson: string, erase: string, shownUnits: string, nowIso: string, unitsJson?: string, shownLpaUnit?: string): string {
  checkArgs('cloudEdit', arguments);
  const read = parseEdit(editJson);
  if (!read.ok) refused(read);
  const outcome = guardedEdit(cloudTarget(erase, nowIso), read.edit, { units: shownUnits, lpaUnit: shownLpaUnit, choicesJson: unitsJson }, nowIso);
  if (!outcome.ok) refused(outcome);
  return JSON.stringify(outcome);
}

export function cloudTarget(erase: string, nowIso: string): EditTarget {
  const at = open;
  if (!at) refused(refuse('not-open', NOT_OPEN));
  return {
    get file() { return at.session.file; },
    stale: () => (at.session.refuses(erase) ? refuse('erased', `${ERASED} Close this and enter the value again.`) : null),
    commit: (next) => commit(at, next, erase, nowIso),
    answer: () => ({ record: JSON.stringify(at.session.file), erase: at.session.eraseIdentity }),
  };
}

export async function cloudErase(historyText: string | null, nowIso: string, keepChat?: (text: string) => string): Promise<string> {
  checkArgs('cloudErase', arguments);
  const at = open;
  if (!at) return eraseResult({ success: false, reason: 'unreachable', error: ERASE_UNREACHABLE, chatErased: false }, null, null, null, false);
  const before = at.session.eraseIdentity;
  if (at.host.erase().kind === 'none') at.host.store.writesOut = 0;
  let chatHistory: string | null = null;
  let cloudChat: CloudChatStep = null;
  let phoneChatWritten = false;
  // Opt-ins observed before the erase and in the copy that took the write. Last call wins.
  let seen: [FileReminderOptIn | undefined, FileReminderOptIn | undefined] = [undefined, undefined];
  // Read the cloud record before touching either chat.
  // Write chat tombstones before sending the erased record.
  const result = await at.session.deleteAllData({
    reminders: (observed, landed) => { seen = [observed, landed]; },
    chat: async () => ({
      eraseAll: async () => {
        // An unreadable cloud chat must never block erasing the phone's chat.
        try {
          await (await ChatSession.open(at.host)).eraseAll();
          cloudChat = 'erased';
        } catch (error) {
          cloudChat = unreadable(error) ? 'unread' : 'unreached';
        }
        chatHistory = await eraseChatText(historyText, nowIso, at.host.deviceId());
        const refused = chatHistory === null ? '' : keepChat?.(chatHistory);
        if (refused) throw new Error(refused);
        phoneChatWritten = chatHistory !== null && keepChat !== undefined;
      },
    }),
  });
  // An erased working copy can still await upload.
  // If the cloud refuses and the mirror fails, only chat may have changed.
  const erased = at.session.eraseIdentity !== before;
  if (result.success) {
    await keepErasedOnPhone(at, nowIso);
    at.unflushed = 0;
    // The iPhone asks for this itself and keeps what it owes (US-81 AC6).
    if (phonePlatform() === 'android') {
      const warning = APPLE_HEALTH_WARNING[await eraseAppleHealth(at.host.store, at.session.eraseIdentity)];
      if (warning) result.warning = [result.warning, warning].filter(Boolean).join(' ');
    }
  } else if (erased) {
    at.session.tryClear(); // the write failed, but the person's erase stands on this phone
    at.unflushed += 1;
    at.host.erase({ type: 'unsent', provider: at.provider, epoch: at.session.file.meta.eraseEpoch ?? 0,
      since: at.host.clock.now(), writes: at.host.store.writesOut });
  }
  // Cancel only opt-ins the erase saw, never live consent. A refused erase cancels nothing.
  const cancel = erased ? toCancel(seen[0], [seen[1], at.session.file.reminderOptIn]).map((row) => row.token) : [];
  return eraseResult(result, cloudChat, chatHistory, erased ? view(at) : null, phoneChatWritten, cancel,
    !result.success && erased && certainlyRefused(at.host.erase()));
}

// If both writes fail, try removing the phone copy again.
// If removal also fails, relaunch can open the pre-erase record.
async function keepErasedOnPhone(at: Open, now: string): Promise<void> {
  const write = () => saveRecordInto(at.phone, at.session.file, { deviceId: at.host.deviceId(), now });
  await write().catch(write).catch(() => __native.phoneRemove());
}

function unreadable(error: unknown): boolean {
  return error instanceof SchemaTooNewError || (error instanceof StorageError && error.cause instanceof SyntaxError);
}

export function cloudVisible(): string {
  checkArgs('cloudVisible', arguments);
  if (!open) return '';
  open.visible = true;
  open.live.visible();
  open.session.flushSync();
  return '';
}

export function cloudHidden(): string {
  checkArgs('cloudHidden', arguments);
  hides += 1;
  if (!open) return '';
  open.visible = false;
  open.live.hidden();
  return '';
}

export async function cloudRefresh(): Promise<CloudWord<'cloudRefresh'>> {
  checkArgs('cloudRefresh', arguments);
  if (!open) return 'same';
  return (await reread(open, 'pressed')) ? 'changed' : 'same';
}

async function reread(at: Open, reason: RefreshReason = 'automatic'): Promise<boolean> {
  // Retry a failed save first. The working copy may be ahead of the cloud.
  at.session.flushSync();
  try {
    const { lastRecord: before, recordReads: reads } = at.host.store;
    const changed = await at.session.refreshFromRemote(reason);
    // Never signal synced with a pending edit or for a skipped read, which also returns false.
    // Only a fresh record can resume reminders.
    if (at.host.store.recordReads !== reads && !__native.pending('get')) __native.notify('synced', before !== at.host.store.lastRecord ? 'read' : '', at.id);
    return changed;
  } catch (error) {
    const failure = cloudFailure(at.provider, error);
    __native.notify('failed', failed(failure, at.host.store.lastRecord), at.id);
    throw failure;
  }
}

export async function cloudFlush(): Promise<CloudWord<'cloudFlush'>> {
  checkArgs('cloudFlush', arguments);
  return open?.unflushed ? flush(open) : 'saved';
}

// Join any save in flight before deciding whether Disconnect must wait.
export async function eraseHeld(): Promise<CloudWord<'cloudEraseHeld'>> {
  const at = open;
  if (at) {
    if (at.host.erase().kind === 'none') return 'none';
    await flush(at);
  } else {
    await sendOwed();
  }
  return heldWord(at ? at.host.erase() : readErase(), clock.now());
}

// Swift ignores notifications from session 0.
async function sendOwed(): Promise<void> {
  const owed = readErase();
  if (owed.kind === 'none' || device === null) return;
  const host = hostFor(owed.provider, device, new PhoneFileAdapter(), 0);
  try {
    await liftDeviceCopy(host);
  } catch (error) {
    host.erase({ type: 'failed', failure: eraseFailure(error), writes: host.store.writesOut });
  } finally {
    end(host.store);
  }
}

async function flush(at: Open): Promise<CloudWord<'cloudFlush'>> {
  const edits = at.unflushed;
  at.unflushed = 0;
  try {
    await at.session.flush();
    return 'saved';
  } catch {
    at.unflushed += edits;
    return 'failed';
  }
}

// On Disconnect, merge the cloud record into the phone file.
// If the cloud is unreachable, the phone keeps its own copy.
// Once it answers, no session sends anything: an unsent edit or erase is on the phone.
export async function cloudClose(copyDown: boolean): Promise<CloudWord<'cloudClose'>> {
  checkArgs('cloudClose', arguments);
  latest += 1;
  const at = open;
  open = null;
  closeInbox(); // also after an open that failed, whose review is still up
  for (const store of sending) if (store !== at?.host.store) end(store);
  if (!at) return 'none';
  return closeAt(at, copyDown);
}

async function closeAt(at: Open, copyDown: boolean): Promise<CloudWord<'cloudClose'>> {
  if (open === at) open = null;
  at.live.stop();
  try {
    await flush(at); // Joins a save already under way, whoever asked for it.
    if (!copyDown) return 'closed';
    await copyCloudDown(at.host);
    return 'copied';
  } catch {
    return 'unreachable';
  } finally {
    end(at.host.store);
  }
}
