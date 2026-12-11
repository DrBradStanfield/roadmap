/**
 * The cloud picker runs one move at a time (US-09 AC45), and the reconnect
 * panel's Drive reconnect and "Use this browser only" are moves too. A move outlives the
 * picker's mount (closing is allowed while it runs), so its state lives in
 * widget-src/standalone/switch-flow.ts, for the page's life, not in the picker.
 * One union, one pure transition, here; no storage, DOM or effects, so a native
 * port can be held to its table (__fixtures__/switch-flow-cases.json). The
 * web's `dispatch` updates synchronously, so it is its own claim: a second
 * start in the same turn already sees the first.
 *
 * Every running state carries its move's `run` id, and `failed`, `navigating`
 * and `settled` name the run they report on, so a report from an older move
 * changes nothing. A move that hands the page to a redirect or a reload is
 * `navigating`; only then can the browser's back-forward cache show this page
 * again with nothing running (`restored`), and only then does a reopened
 * picker mean the page did not leave (`reopened`), so the move is over. A
 * stopped load tells the page nothing, so a page still here `HAND_OFF_MS` after
 * its hand-off did not leave either (`stayed`, US-09 AC45a). A move
 * still waiting on a fetch stays claimed. `cancel` is "Stop reconnecting": it
 * ends only a reconnect whose popup answer is not yet saved, with no error text.
 * Once the answer is saved (`saved`), the reconnect is `reconnected` and runs
 * to its reload. A popup answer is kept only while `isCurrentRun` holds for its
 * reconnect.
 */
import type { StorageBackendId } from './adapter';

/** The picker step a move started from, where a reopened picker shows it. */
export type MoveStep = 'list' | 'github' | 'self-host' | 'log-off';

/** Where a move goes: every record home a person can choose (the web's `Backend`). */
export type SwitchTarget = Exclude<StorageBackendId, 'file' | 'memory'>;

/** `run` is the latest move's id; idle keeps it so the next move's is new. */
export type SwitchFlow =
  | { kind: 'idle'; run: number; error: string | null }
  | { kind: 'switching'; run: number; to: SwitchTarget; step: MoveStep }
  | { kind: 'loggingOff'; run: number }
  | { kind: 'navigating'; run: number; step: MoveStep }
  | { kind: 'reconnecting'; run: number }
  /** The popup's grant is saved: local edits go up, then the page reloads. Nothing stops it. */
  | { kind: 'reconnected'; run: number };

export type SwitchEvent =
  | { type: 'start'; to: SwitchTarget; step: Exclude<MoveStep, 'log-off'> }
  | { type: 'logOff' }
  | { type: 'reconnect' }
  | { type: 'navigating'; run: number }
  | { type: 'settled'; run: number }
  | { type: 'failed'; run: number; message: string }
  | { type: 'cancel'; run: number }
  | { type: 'saved'; run: number }
  | { type: 'clearError' }
  | { type: 'restored' }
  | { type: 'reopened' }
  | { type: 'stayed'; run: number };

/** The step a running state shows on a reopened picker. */
export function stepOf(state: SwitchFlow): MoveStep | null {
  if (state.kind === 'idle') return null;
  if (state.kind === 'reconnecting' || state.kind === 'reconnected') return 'list';
  return state.kind === 'loggingOff' ? 'log-off' : state.step;
}

/** `run` is true only when the event claimed the flow: its caller then runs the move. */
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
