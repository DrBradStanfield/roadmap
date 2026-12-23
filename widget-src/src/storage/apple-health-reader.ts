import { appleHealthSpec, readable, type AppleHealthFile } from '@roadmap/health-core/apple-health-file';
import type { StorageAdapter } from '@roadmap/health-core/adapter';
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
  | { phase: 'done'; erase: string; days: Days };

type Event = { type: 'drop' } | { type: 'read'; erase: string }
  | { type: 'answer'; request: State; days: Days };

export function transition(state: State, event: Event): State {
  switch (event.type) {
    case 'drop': return { phase: 'idle' };
    case 'read':
      return state.phase === 'idle' ? { phase: 'reading', erase: event.erase } : state;
    case 'answer':
      return state.phase === 'reading' && state === event.request
        ? { phase: 'done', erase: state.erase, days: event.days } : state;
  }
}

let state: State = { phase: 'idle' };
let source: { adapter: CloudAdapter; identity: () => string; shown: (erase: string) => boolean } | null = null;
const listeners = new Set<() => void>();

function send(event: Event) {
  const next = transition(state, event);
  if (next === state) return;
  state = next;
  listeners.forEach(listener => listener());
}

export function setAppleHealthSource(adapter: CloudAdapter | null, identity = () => '', shown = (_: string) => false) {
  source = adapter ? { adapter, identity, shown } : null;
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
  const stop = subscribeSignIn(check);
  const off = onHealthWritesChange(check);
  window.addEventListener('storage', check);
  window.addEventListener(DRAFTS_CLEARED_EVENT, drop);
  return () => {
    stop();
    off();
    listeners.delete(listener);
    window.removeEventListener('storage', check);
    window.removeEventListener(DRAFTS_CLEARED_EVENT, drop);
  };
}

export async function readAppleHealth() {
  const cloud = connected();
  if (!cloud) return;
  const erase = cloud.identity();
  const before = state;
  send({ type: 'read', erase });
  const request = state;
  if (before === request || request.phase !== 'reading') return;
  let days: Days = {};
  try {
    const file = await new SyncManager(cloud.adapter, 'web', appleHealthSpec).load();
    days = readable(file, erase).days;
  } catch (error) {
    Sentry.captureException(recordFailure(error, 'Apple Health read failed'), { tags: { area: 'apple-health', op: 'read' } });
  }
  if (state !== request) return;
  send(appleHealthSnapshot() === request ? { type: 'answer', request, days } : { type: 'drop' });
}
