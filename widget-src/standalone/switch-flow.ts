/**
 * The page's one copy of the cloud picker's move (US-09 AC45): the store, the
 * claim, and the effects. The pure union and `transition`, and every rule they
 * keep, live in health-core (packages/health-core/src/switch-flow.ts). A move
 * outlives the picker's mount, so its state lives here, for the page's life.
 * `dispatch` updates synchronously, so it is its own claim: a second start in
 * the same turn already sees the first.
 *
 * Never holds a credential: the GitHub token and the WebDAV password stay in
 * the picker's component state and die with its mount.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { logOffId, type LogOffId } from '../src/lib/storage';
import { getBackendKind } from '../src/lib/roadmap-data';
import { exitAnswered, rereadStoredHome } from '../src/storage/sign-in-state';
import { transition, type SwitchEvent, type SwitchFlow } from '@roadmap/health-core/switch-flow';

let flow: SwitchFlow = { kind: 'idle', run: 0, error: null };
const listeners = new Set<() => void>();

export function getSwitchFlow(): SwitchFlow {
  return flow;
}

/** True only while the move that claimed `run` still runs: for a reconnect,
 *  while the flow is still `reconnecting` or `reconnected` at that run. The one
 *  place a popup answer is refused: once the reconnect stopped, it saves nothing. */
export function isCurrentRun(run: number, state: SwitchFlow = flow): boolean {
  return state.run === run && state.kind !== 'idle' && state.kind !== 'navigating';
}

export function subscribeSwitchFlow(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function dispatch(event: SwitchEvent): boolean {
  const { next, run } = transition(flow, event);
  if (next !== flow) {
    const stayed = flow.kind === 'navigating' && next.kind === 'idle';
    flow = next;
    // However a hand-off ends with the page still here, a page on this browser's copy shows the home this
    // browser now stores (US-09 AC52); a page on a cloud still runs on it until a reload.
    if (stayed && getBackendKind() === 'local') rereadStoredHome();
    listeners.forEach((listener) => listener());
  }
  return run;
}

/** What a running move is handed: its run id, the log-off id it began under (US-09
 *  AC45), and `navigating()`, to call just before it hands the page to a redirect. */
export interface Move {
  run: number;
  gen: LogOffId;
  navigating: () => void;
}

/** Claim the flow with `event`; when it is claimed, run the move and report how it ended. */
export async function runMove(event: SwitchEvent, move: (m: Move) => Promise<void>): Promise<void> {
  if (!dispatch(event)) return;
  exitAnswered(); // any move answers the reconnect panel's exit question (US-09 AC51)
  const { run } = flow;
  const gen = logOffId();
  try {
    await move({ run, gen, navigating: () => dispatch({ type: 'navigating', run }) });
    dispatch({ type: 'settled', run });
  } catch (e) {
    dispatch({ type: 'failed', run, message: e instanceof Error ? e.message : 'Connection failed.' });
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) dispatch({ type: 'restored' });
  });
}

/** How long a page may stay after handing itself to a redirect or reload
 *  before the move counts as over: a page that really leaves is gone by then. */
export const HAND_OFF_MS = 15_000;

/** Every surface that shows the flow frees a hand-off that never left (US-09 AC45a). */
export function useSwitchFlow(): SwitchFlow {
  const state = useSyncExternalStore(subscribeSwitchFlow, getSwitchFlow, getSwitchFlow);
  const handedOff = state.kind === 'navigating' ? state.run : null;
  useEffect(() => {
    if (handedOff === null) return;
    const timer = setTimeout(() => dispatch({ type: 'stayed', run: handedOff }), HAND_OFF_MS);
    return () => clearTimeout(timer);
  }, [handedOff]);
  return state;
}

/** Tests only: a fresh page's idle flow without a fresh module graph. */
export function resetSwitchFlow(): void {
  flow = { kind: 'idle', run: 0, error: null };
}
