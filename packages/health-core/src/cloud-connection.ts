/**
 * The phone apps' cloud connection. The web does not run it: its connection is rebuilt from storage on each load.
 * CloudConnection.swift is a hand port, held to __fixtures__/cloud-connection-cases.json (US-25 AC11m, US-52 AC18).
 * States, events and effects are plain JSON, so a native client can also pass them through an engine door.
 */
import type { StorageBackendId } from './adapter';
import { PLACE, type Place } from './sync-words';

export type CloudProvider = Extract<StorageBackendId, 'dropbox' | 'google-drive'>;

/** Carried, never read. */
export type CloudView = Readonly<Record<string, string | number>>;
/** Carried, never read. The machine makes only `{ kind: 'busy' }`. */
export type CloudProblem = Readonly<{ kind: string; [field: string]: string | number }>;

/** Epoch milliseconds. */
type Instant = number;

/** Each session's newest record and last failure before handover, by session. */
export interface Held {
  news: Record<number, CloudView>;
  failures: Record<number, CloudProblem>;
}

export type CloudSave = { kind: 'clean'; at: Instant } | { kind: 'saving' } | { kind: 'failed'; problem: CloudProblem };

/** `connectedAt` is the attempt this connection began at. Sign-ins begun before it are dropped. */
interface Connected {
  provider: CloudProvider;
  attempt: number;
  connectedAt: number;
}

/** True until the first open lands. That open merges the phone's record into the cloud's first (US-25 AC85). */
interface First { firstConnect: boolean }

/** A cloud is connected but no session is open. */
type Closed = Connected & First & { kind: 'closed'; problem: CloudProblem | null };
/** An edit during an open requires another try. */
type Opening = Connected & First & { kind: 'opening'; tries: number; editsSince: number; held: Held };
type Open = Connected & { kind: 'open'; session: number; save: CloudSave };

export type CloudConnection =
  | { kind: 'phone'; attempt: number; copiedFrom: CloudProvider | null }
  | Closed
  | Opening
  | Open
  /** Disconnect is copying the record down and removing the cloud's files. */
  | (First & { kind: 'closing'; provider: CloudProvider; attempt: number });

/** `waiting` means the save has not landed yet. */
export type CloudOutcome = { kind: 'done' } | { kind: 'waiting' } | { kind: 'failed'; problem: CloudProblem };

export type CloudNews =
  | { kind: 'saving' | 'saved' | 'synced' | 'syncedRead' | 'other' }
  | { kind: 'failed'; problem: CloudProblem }
  | { kind: 'changed'; view: CloudView };

export type CloudEvent =
  /** `firstConnect` is the phone's stored fact, written before the provider file. Missing, or for another cloud, is false. */
  | { type: 'launched'; provider: CloudProvider | null; firstConnect: boolean }
  | { type: 'signInStarted'; provider: CloudProvider }
  /** `key` is `signInKey` when sign-in began. `otherAccount` means the account on file differs from the one signed in. */
  | { type: 'signInReturned'; key: number; provider: CloudProvider; otherAccount: boolean }
  /** `onFile` means the provider file remains after cleanup, so a relaunch sees a connected cloud. */
  | { type: 'keepFailed'; attempt: number; problem: CloudProblem; onFile: boolean }
  | { type: 'openStarted' }
  | { type: 'edited' }
  | { type: 'opened'; attempt: number; session: number; at: Instant }
  | { type: 'openFailed'; attempt: number; problem: CloudProblem }
  | { type: 'news'; session: number; news: CloudNews; at: Instant }
  | { type: 'syncStarted' }
  | { type: 'syncEnded'; session: number; outcome: CloudOutcome; at: Instant }
  | { type: 'eraseEnded'; session: number; outcome: CloudOutcome; at: Instant }
  | { type: 'disconnectStarted' }
  /** `close` is the engine's cloudClose answer, or null when it gave none. A later engine may add words. */
  | { type: 'disconnectEnded'; attempt: number; close: string | null }
  /** The provider file stayed after a retry, or a switch stopped during copy-down. */
  | { type: 'closeFailed'; attempt: number };

/** Run effects in order. */
export type CloudEffect =
  | { type: 'refuse'; message: string }
  | { type: 'cancel' }
  /** Keep tokens first, the provider file last. */
  | { type: 'keep' }
  /** Remove the tokens and account files a failed first connect wrote. */
  | { type: 'unkeep' }
  /** Edits wait on the phone marked pending. */
  | { type: 'showPhone' }
  | { type: 'showCloud'; view: CloudView }
  /** The record was synced with this cloud. */
  | { type: 'remember'; provider: CloudProvider }
  /**
   * Open only if still at this attempt. A later step may have moved on. `mergePhone` merges the phone's record in
   * whatever its pending marker says.
   */
  | { type: 'open'; attempt: number; firstConnect: boolean; mergePhone: boolean }
  /** Close without a copy down, only if still at this attempt. */
  | { type: 'closeSession'; attempt: number };

export interface CloudStep {
  next: CloudConnection;
  effects: CloudEffect[];
}

export type CloudStatus =
  | { kind: 'onPhone' | 'connecting' | 'saving' | 'disconnecting' }
  | { kind: 'synced'; at: Instant }
  | { kind: 'problem'; problem: CloudProblem };

const MAX_TRIES = 3;
const LABELS: Record<CloudProvider, string> = { dropbox: 'Dropbox', 'google-drive': 'Google Drive' };

/** A reopen keeps the key. Disconnect or a new connection changes it. */
export function signInKey(state: CloudConnection): number {
  return state.kind === 'phone' || state.kind === 'closing' ? state.attempt : state.connectedAt;
}

/** `pending` means the phone holds changes the cloud lacks. Set it before every edit, clear it only once a save has landed. */
export function statusOf(state: CloudConnection, pending: boolean): CloudStatus {
  switch (state.kind) {
    case 'phone': return { kind: 'onPhone' };
    case 'closed': return state.problem ? { kind: 'problem', problem: state.problem } : { kind: 'connecting' };
    case 'opening': return { kind: 'connecting' };
    case 'open':
      if (state.save.kind === 'failed') return { kind: 'problem', problem: state.save.problem };
      return state.save.kind === 'saving' || pending ? { kind: 'saving' } : { kind: 'synced', at: state.save.at };
    case 'closing': return { kind: 'disconnecting' };
  }
}

export function transition(state: CloudConnection, event: CloudEvent, place: Place = PLACE.phone): CloudStep {
  const stay = step(state);
  switch (event.type) {
    case 'launched':
      if (state.kind !== 'phone' || state.attempt !== 0 || !event.provider) return stay;
      return step({ kind: 'closed', provider: event.provider, attempt: 0, connectedAt: 0, firstConnect: event.firstConnect, problem: null });

    case 'signInStarted':
      if (state.kind === 'phone') return stay;
      if (state.kind === 'closing') return step(state, { type: 'cancel' });
      return state.provider === event.provider ? stay : refuseAnother(state, event.provider);

    case 'signInReturned':
      return signInReturned(state, event, place);

    case 'keepFailed':
      if ((state.kind !== 'opening' && state.kind !== 'open') || state.attempt !== event.attempt) return stay;
      if (!event.onFile) return step({ kind: 'phone', attempt: state.attempt, copiedFrom: null }, { type: 'unkeep' });
      return step(closed({ ...state, firstConnect: isFirst(state) }, event.problem), { type: 'closeSession', attempt: state.attempt }, { type: 'showPhone' });

    case 'openStarted':
      return state.kind === 'closed' ? reopen(state) : stay;

    case 'edited':
      if (state.kind === 'opening') return step({ ...state, editsSince: state.editsSince + 1 });
      // While closed, edits wait on the phone marked pending. While closing, the engine refuses them.
      return state.kind === 'open' ? saved(state, { kind: 'saving' }) : stay;

    case 'opened':
      // A newer open or close supersedes a late open and closes its session.
      return state.kind === 'opening' && state.attempt === event.attempt ? opened(state, event.session, event.at) : stay;

    case 'openFailed':
      return state.kind === 'opening' && state.attempt === event.attempt ? step(closed(state, event.problem)) : stay;

    case 'news':
      if (state.kind === 'opening') return step({ ...state, held: hold(state.held, event.session, event.news) });
      return state.kind === 'open' && state.session === event.session ? heard(state, event.news, event.at) : stay;

    case 'syncStarted':
      return state.kind === 'open' ? saved(state, { kind: 'saving' }) : stay;

    case 'syncEnded':
      return state.kind === 'open' && state.session === event.session ? ended(state, event.outcome, event.at) : stay;

    case 'eraseEnded':
      if (state.kind !== 'open' || state.session !== event.session) return stay;
      // Use the erase's own result. A failure the save loop already named keeps its words.
      return event.outcome.kind === 'failed' && state.save.kind === 'failed' ? stay : ended(state, event.outcome, event.at);

    case 'disconnectStarted':
      if (state.kind === 'phone') return stay;
      if (state.kind === 'closing') return step(state, { type: 'cancel' });
      return step({ kind: 'closing', provider: state.provider, attempt: state.attempt + 1, firstConnect: isFirst(state) });

    case 'disconnectEnded':
      if (state.kind !== 'closing' || state.attempt !== event.attempt) return stay;
      return step({ kind: 'phone', attempt: state.attempt, copiedFrom: event.close === 'copied' ? state.provider : null });

    case 'closeFailed':
      if (state.kind !== 'closing' || state.attempt !== event.attempt) return stay;
      // Even if Disconnect fails, drop sign-ins begun before it.
      return step(
        closed({ ...state, connectedAt: state.attempt }, null),
        { type: 'showPhone' },
      );
  }
}

function step(next: CloudConnection, ...effects: CloudEffect[]): CloudStep {
  return { next, effects };
}

function isFirst(state: CloudConnection): boolean {
  return 'firstConnect' in state && state.firstConnect;
}

function closed({ provider, attempt, connectedAt, firstConnect }: Connected & First, problem: CloudProblem | null): Closed {
  return { kind: 'closed', provider, attempt, connectedAt, firstConnect, problem };
}

function firstTry(connected: Connected & First, ...before: CloudEffect[]): CloudStep {
  const { attempt, firstConnect } = connected;
  return step({ kind: 'opening', ...connected, tries: 1, editsSince: 0, held: { news: {}, failures: {} } },
    ...before, { type: 'open', attempt, firstConnect, mergePhone: false });
}

function reopen(state: Closed | Opening | Open, ...before: CloudEffect[]): CloudStep {
  const { provider, connectedAt } = state;
  return firstTry({ provider, attempt: state.attempt + 1, connectedAt, firstConnect: isFirst(state) }, ...before);
}

function saved(state: Open, save: CloudSave): CloudStep {
  return step({ ...state, save });
}

function ended(state: Open, outcome: CloudOutcome, at: Instant): CloudStep {
  switch (outcome.kind) {
    case 'done': return saved(state, { kind: 'clean', at });
    case 'waiting': return step(state);
    case 'failed': return saved(state, outcome);
  }
}

function signInReturned(state: CloudConnection, event: Extract<CloudEvent, { type: 'signInReturned' }>, place: Place): CloudStep {
  if (state.kind === 'closing') return step(state, { type: 'cancel' });
  if (state.kind === 'phone') {
    if (event.key !== state.attempt) return step(state, { type: 'cancel' });
    const attempt = state.attempt + 1;
    return firstTry({ provider: event.provider, attempt, connectedAt: attempt, firstConnect: true }, { type: 'keep' });
  }
  const key = signInKey(state);
  if (event.provider !== state.provider) {
    // `key - 1` is a sign-in begun on the phone right before this connection.
    // Refuse another cloud with words; drop older post-Disconnect sign-ins silently.
    if (event.key === key || event.key === key - 1) return refuseAnother(state, event.provider);
    return step(state, { type: 'cancel' });
  }
  if (event.key !== key) return step(state, { type: 'cancel' });
  if (event.otherAccount) {
    return step(state, {
      type: 'refuse',
      message: `That is a different ${LABELS[event.provider]} account from the one ${place} syncs with. To use it, disconnect first, then connect it.`,
    });
  }
  if (state.kind === 'open') return reopen(state, { type: 'keep' }, { type: 'showPhone' });
  // The open in flight may have used the old grant. Restart under the new tokens.
  return reopen(state, { type: 'keep' });
}

function refuseAnother(state: Closed | Opening | Open, provider: CloudProvider): CloudStep {
  return step(state, { type: 'refuse', message: `Disconnect from ${LABELS[state.provider]} first, then connect ${LABELS[provider]}.` });
}

function opened(state: Opening, session: number, at: Instant): CloudStep {
  const { provider, attempt, connectedAt, held } = state;
  if (state.editsSince === 0) {
    const problem = held.failures[session];
    const view = held.news[session];
    return step(
      { kind: 'open', provider, attempt, connectedAt, session, save: problem ? { kind: 'failed', problem } : { kind: 'clean', at } },
      ...(view ? [{ type: 'showCloud' as const, view }] : []),
      { type: 'remember', provider },
    );
  }
  // Close the last session so nothing polls behind the phone's record.
  if (state.tries >= MAX_TRIES) return step(closed({ ...state, firstConnect: false }, { kind: 'busy' }), { type: 'closeSession', attempt });
  return step(
    { ...state, attempt: attempt + 1, tries: state.tries + 1, editsSince: 0, firstConnect: false },
    { type: 'open', attempt: attempt + 1, firstConnect: false, mergePhone: true },
  );
}

function hold(held: Held, session: number, news: CloudNews): Held {
  switch (news.kind) {
    case 'failed': return { ...held, failures: { ...held.failures, [session]: news.problem } };
    case 'saved':
    case 'synced':
    case 'syncedRead': {
      const { [session]: _, ...failures } = held.failures;
      return { ...held, failures };
    }
    case 'changed': return { ...held, news: { ...held.news, [session]: news.view } };
    case 'saving':
    case 'other': return held;
  }
}

function heard(state: Open, news: CloudNews, at: Instant): CloudStep {
  switch (news.kind) {
    case 'saving': return saved(state, { kind: 'saving' });
    case 'saved':
    case 'synced':
    case 'syncedRead': return saved(state, { kind: 'clean', at });
    case 'failed': return saved(state, { kind: 'failed', problem: news.problem });
    case 'changed': return step(state, { type: 'showCloud', view: news.view });
    case 'other': return step(state);
  }
}
