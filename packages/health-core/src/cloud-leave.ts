/**
 * Leaving a cloud on a phone, by Disconnect or a switch: the row that asks, and what an erase the cloud has not taken does.
 * The web leaves by its own rules. Swift holds `transition`, `press` and the leave decisions by hand (SyncView.swift,
 * CloudSync.disconnectOutcome), held to __fixtures__/cloud-leave-cases.json (US-25 AC35, AC36). The engine runs `heldWord`.
 */
import type { StorageBackendId } from './adapter';

type Provider = Extract<StorageBackendId, 'dropbox' | 'google-drive'>;

export type LeavePurpose = { kind: 'disconnect' } | { kind: 'switchTo'; provider: Provider };

/** `provider` is the connected cloud. */
export type LeaveAsk =
  | { kind: 'idle' }
  | { kind: 'checking' | 'confirm' | 'notErased' | 'closing'; provider: Provider; purpose: LeavePurpose };

export type LeaveOutcome =
  /** On the phone. `copied` means the cloud record was merged down first. */
  | { kind: 'done'; copied: boolean }
  /** An erase or another Disconnect is running. Nothing changed. */
  | { kind: 'refused' }
  /**
   * The provider file stayed, so the phone is still connected and must open the record again: by now the session has
   * closed, waiting edits were flushed and the cloud record may have been merged down.
   */
  | { kind: 'failed' }
  /** Still connected. A switch's copy down could not read the cloud. */
  | { kind: 'unreachable' }
  /** Still open. The erase is unsent over a failure that may pass. */
  | { kind: 'eraseUnsent' }
  /** Still open. The provider refused the erase and none of it reached the cloud, so the person is asked. */
  | { kind: 'eraseRefused' };

/**
 * What the engine says of an erase the cloud has not taken. `none`: nothing unsent. `transient`: may pass.
 * `expired`: unsent for 24 hours. `definite`: none of it reached the cloud. `unknown`: it may have.
 */
export type HeldWord = 'none' | 'transient' | 'definite' | 'unknown' | 'expired';

export type LeaveEvent =
  | { type: 'tapped'; provider: Provider; purpose: LeavePurpose }
  /** `held` is null when the engine gave no word. A later engine may add words. */
  | { type: 'answered'; held: string | null; connected: Provider | null }
  | { type: 'confirmed' }
  | { type: 'cancelled' }
  /** A switch finishing late must never reset an ask opened since. */
  | { type: 'ended'; outcome: LeaveOutcome; from: Provider; purpose: LeavePurpose }
  | { type: 'providerChanged'; connected: Provider | null };

/** `run` carries `acknowledging`: the person said yes to a refused erase. */
export type LeavePress = { kind: 'ask' } | { kind: 'run'; acknowledging: boolean } | { kind: 'nothing' };

const IDLE: LeaveAsk = { kind: 'idle' };

const samePurpose = (a: LeavePurpose, b: LeavePurpose): boolean =>
  a.kind === 'disconnect' ? b.kind === 'disconnect' : b.kind === 'switchTo' && a.provider === b.provider;

/** The row whose question is up, or null. */
export function questionOf(state: LeaveAsk): LeavePurpose | null {
  return state.kind === 'confirm' || state.kind === 'notErased' ? state.purpose : null;
}

/** The engine is being asked, or the leave runs. */
export function working(state: LeaveAsk): boolean {
  return state.kind === 'checking' || state.kind === 'closing';
}

/** What a press on the row for `purpose` does. */
export function press(state: LeaveAsk, connected: Provider | null, purpose: LeavePurpose): LeavePress {
  if (!connected) return { kind: 'nothing' };
  if (state.kind === 'idle') return { kind: 'ask' };
  const question = questionOf(state);
  if (!question || state.provider !== connected || !samePurpose(question, purpose)) return { kind: 'nothing' };
  return { kind: 'run', acknowledging: state.kind === 'notErased' };
}

export function transition(state: LeaveAsk, event: LeaveEvent): LeaveAsk {
  if (state.kind === 'idle') {
    return event.type === 'tapped' ? { kind: 'checking', provider: event.provider, purpose: event.purpose } : state;
  }
  switch (event.type) {
    case 'tapped':
      return state;
    case 'providerChanged':
      return event.connected === state.provider ? state : IDLE;
    case 'answered':
      if (state.kind !== 'checking') return state;
      if (event.connected !== state.provider) return IDLE;
      return { ...state, kind: event.held === 'definite' ? 'notErased' : 'confirm' };
    case 'confirmed':
      return questionOf(state) ? { ...state, kind: 'closing' } : state;
    case 'cancelled':
      return questionOf(state) ? IDLE : state;
    case 'ended':
      if (state.kind !== 'closing' || event.from !== state.provider || !samePurpose(event.purpose, state.purpose)) return state;
      return event.outcome.kind === 'eraseRefused' ? { ...state, kind: 'notErased' } : IDLE;
  }
}

/** Asked again before anything closes. Null means go on. Only a failure that may pass holds; only a sure refusal asks. */
export function heldBack(held: string | null, acknowledging: boolean): LeaveOutcome | null {
  if (held === 'transient') return { kind: 'eraseUnsent' };
  return held === 'definite' && !acknowledging ? { kind: 'eraseRefused' } : null;
}

/** After the session closed. `close` is the engine's cloudClose word, null when it threw. A plain Disconnect never stops here. */
export function afterClose(close: string | null, forSwitch: boolean): LeaveOutcome {
  // 'none' means no session was open, so there was nothing to copy.
  const read = close === 'copied' || close === 'closed' || close === 'none';
  return forSwitch && !read ? { kind: 'unreachable' } : { kind: 'done', copied: close === 'copied' };
}

/** A transient failure holds a leave for 24 hours from the first failed send. */
export const HOLD_MS = 24 * 60 * 60 * 1000;

/** Epoch milliseconds. A clock set backwards still counts as within the hold. */
export function holdsStill(since: number, now: number): boolean {
  return now - since < HOLD_MS;
}

type HeldErase =
  | { kind: 'none' }
  | { kind: 'owed'; since: number; failure: 'transient' | 'definite' | 'unknown'; delivery: 'refused' | 'possible' };

/** A refusal after a possible delivery leaves the erase's outcome unknown. */
export function heldWord(erase: HeldErase, now: number): HeldWord {
  if (erase.kind === 'none') return 'none';
  if (erase.failure === 'definite' && erase.delivery === 'possible') return 'unknown';
  return erase.failure === 'transient' && !holdsStill(erase.since, now) ? 'expired' : erase.failure;
}
