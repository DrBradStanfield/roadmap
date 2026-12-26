import { appleHealthSpec, readable, type AppleHealthFile } from '@roadmap/health-core/apple-health-file';
import type { StorageAdapter } from '@roadmap/health-core/adapter';
import { SAVE_RETRY_MS } from '@roadmap/health-core/live-refresh';
import { SyncManager } from '@roadmap/health-core/sync-manager';
import { Sentry } from '../lib/sentry';
import { recordFailure } from '../lib/error-diagnostics';
import { DRAFTS_CLEARED_EVENT, onHealthWritesChange, ownsOffFileData } from '../lib/storage';
import { currentSignIn, subscribeSignIn } from './sign-in-state';

type CloudAdapter = StorageAdapter & { sameAccount?: () => boolean };
type Days = AppleHealthFile['days'];
type State =
  | { phase: 'idle' }
  | { phase: 'reading'; erase: string }
  | { phase: 'failed'; erase: string; at: number }
  | { phase: 'done'; erase: string; days: Days };

type Event = { type: 'drop' } | { type: 'online' } | { type: 'shown'; now: number }
  | { type: 'read'; erase: string; now: number }
  | { type: 'answer'; request: State; days: Days } | { type: 'fail'; request: State; now: number };

// A failed read stays failed until the browser is back online, or the tab or a card is seen again a minute on.
// Going back to idle at once would loop: a card in view reads whenever the state is idle.
const rested = (state: State, now: number) => state.phase === 'failed' && now - state.at >= SAVE_RETRY_MS;

export function transition(state: State, event: Event): State {
  switch (event.type) {
    case 'drop': return { phase: 'idle' };
    case 'read':
      return state.phase === 'idle' || rested(state, event.now) ? { phase: 'reading', erase: event.erase } : state;
    case 'answer':
      return state.phase === 'reading' && state === event.request
        ? { phase: 'done', erase: state.erase, days: event.days } : state;
    case 'fail':
      return state.phase === 'reading' && state === event.request
        ? { phase: 'failed', erase: state.erase, at: event.now } : state;
    case 'online': return state.phase === 'failed' ? { phase: 'idle' } : state;
    case 'shown': return rested(state, event.now) ? { phase: 'idle' } : state;
  }
}

let state: State = { phase: 'idle' };
let source: { adapter: CloudAdapter; identity: () => string; shown: (erase: string) => boolean } | null = null;
let reported = false; // One report for a page's source, however many reads fail.
const listeners = new Set<() => void>();

function send(event: Event) {
  const next = transition(state, event);
  if (next === state) return;
  state = next;
  listeners.forEach(listener => listener());
}

export function setAppleHealthSource(adapter: CloudAdapter | null, identity = () => '', shown = (_: string) => false) {
  source = adapter ? { adapter, identity, shown } : null;
  reported = false;
  send({ type: 'drop' });
}

function connected() {
  const signIn = currentSignIn();
  return source && signIn.kind === 'signedIn' && signIn.provider === source.adapter.id
    && source.adapter.sameAccount?.() && ownsOffFileData(source.adapter.id) && source.shown(source.identity()) ? source : null;
}

export function appleHealthSnapshot() {
  const cloud = connected();
  return cloud && (state.phase === 'idle' || state.erase === cloud.identity()) ? state : null;
}

export function subscribeAppleHealth(listener: () => void) {
  listeners.add(listener);
  const check = () => {
    if (!appleHealthSnapshot() && state.phase !== 'idle') send({ type: 'drop' });
    else listener();
  };
  const drop = () => send({ type: 'drop' });
  const online = () => send({ type: 'online' });
  const shown = () => { if (document.visibilityState === 'visible') send({ type: 'shown', now: Date.now() }); };
  const stop = subscribeSignIn(check);
  const off = onHealthWritesChange(check);
  window.addEventListener('storage', check);
  window.addEventListener(DRAFTS_CLEARED_EVENT, drop);
  window.addEventListener('online', online);
  document.addEventListener('visibilitychange', shown);
  return () => {
    stop();
    off();
    listeners.delete(listener);
    window.removeEventListener('storage', check);
    window.removeEventListener(DRAFTS_CLEARED_EVENT, drop);
    window.removeEventListener('online', online);
    document.removeEventListener('visibilitychange', shown);
  };
}

export async function readAppleHealth() {
  const cloud = connected();
  if (!cloud) return;
  const erase = cloud.identity();
  const before = state;
  send({ type: 'read', erase, now: Date.now() });
  const request = state;
  if (before === request || request.phase !== 'reading') return;
  let days: Days | null = null;
  try {
    const file = await new SyncManager(cloud.adapter, 'web', appleHealthSpec).load();
    days = readable(file, erase).days;
  } catch (error) {
    if (!reported) Sentry.captureException(recordFailure(error, 'Apple Health read failed'), { tags: { area: 'apple-health', op: 'read' } });
    reported = true;
  }
  if (state !== request) return;
  if (appleHealthSnapshot() !== request) return send({ type: 'drop' });
  send(days ? { type: 'answer', request, days } : { type: 'fail', request, now: Date.now() });
}
