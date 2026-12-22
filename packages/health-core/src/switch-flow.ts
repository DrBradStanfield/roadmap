import type { StorageBackendId } from './adapter';

/** The picker step a move started from, shown when reopened. */
export type MoveStep = 'list' | 'github' | 'self-host' | 'log-off';

export type SwitchTarget = Exclude<StorageBackendId, 'file' | 'memory'>;

// A move outlives the picker. Keep its state for the page’s life.
// Idle keeps the latest run id so the next move gets a new one.
export type SwitchFlow =
  | { kind: 'idle'; run: number; error: string | null }
  | { kind: 'switching'; run: number; to: SwitchTarget; step: MoveStep }
  | { kind: 'loggingOff'; run: number }
  /** Handed off to a redirect or reload. A pending fetch stays claimed. */
  | { kind: 'navigating'; run: number; step: MoveStep }
  | { kind: 'reconnecting'; run: number }
  /** The popup grant is saved. Upload local edits and reload. Cannot be cancelled. */
  | { kind: 'reconnected'; run: number };

export type SwitchEvent =
  | { type: 'start'; to: SwitchTarget; step: Exclude<MoveStep, 'log-off'> }
  | { type: 'logOff' }
  | { type: 'reconnect' }
  | { type: 'navigating'; run: number }
  | { type: 'settled'; run: number }
  | { type: 'failed'; run: number; message: string }
  | { type: 'cancel'; run: number }
  // Keep a popup answer only while its reconnect is the current run.
  | { type: 'saved'; run: number }
  | { type: 'clearError' }
  | { type: 'restored' } // browser back-forward cache showed the page again
  | { type: 'reopened' }
  | { type: 'stayed'; run: number }; // Still here after the hand-off timeout. A stopped load gives no signal.

export function stepOf(state: SwitchFlow): MoveStep | null {
  if (state.kind === 'idle') return null;
  if (state.kind === 'reconnecting' || state.kind === 'reconnected') return 'list';
  return state.kind === 'loggingOff' ? 'log-off' : state.step;
}

/** Apply `next` synchronously so a second start sees the first.
 *  Run the move only when `run` is true. */
export function transition(state: SwitchFlow, event: SwitchEvent): { next: SwitchFlow; run: boolean } {
  const same = { next: state, run: false };
  if (state.kind === 'idle') {
    if (event.type === 'start') return { next: { kind: 'switching', run: state.run + 1, to: event.to, step: event.step }, run: true };
    if (event.type === 'logOff') return { next: { kind: 'loggingOff', run: state.run + 1 }, run: true };
    if (event.type === 'reconnect') return { next: { kind: 'reconnecting', run: state.run + 1 }, run: true };
    if (event.type === 'clearError' && state.error !== null) return { next: { kind: 'idle', run: state.run, error: null }, run: false };
    return same;
  }
  if (event.type === 'restored' || event.type === 'reopened' || event.type === 'stayed') {
    const left = state.kind === 'navigating' && (event.type !== 'stayed' || event.run === state.run);
    return left ? { next: { kind: 'idle', run: state.run, error: null }, run: false } : same;
  }
  if (!('run' in event) || event.run !== state.run) return same;
  if (event.type === 'failed') return { next: { kind: 'idle', run: state.run, error: event.message }, run: false };
  if (state.kind === 'navigating') return same;
  if (event.type === 'cancel' || event.type === 'saved') {
    if (state.kind !== 'reconnecting') return same;
    return { next: event.type === 'cancel' ? { kind: 'idle', run: state.run, error: null } : { kind: 'reconnected', run: state.run }, run: false };
  }
  return { next: { kind: 'navigating', run: state.run, step: stepOf(state)! }, run: false };
}
