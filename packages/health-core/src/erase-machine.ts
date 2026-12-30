/**
 * Only this machine counts remote erases. Never relay them. Use the identity in REMOTE_CHANGED rather than
 * sampling the store again.
 * Dispatch own-start at the initial read. After deleteUserData resolves, check identity and dispatch
 * without another await. Any change means own-end, even on failure.
 * Check identity across awaits. Show and dispatch read together only on a match or saves may fail.
 * On first load, show a changed snapshot without dispatching read and retry the arrival at loaded.
 * Dispatch loaded with the last page write or first-read failure. A failed first read allows Delete and
 * remote reads but saves require reload.
 * Only epochs order erases. Within one epoch, merge can select an earlier erasedAt when one erase lists the
 * other. Follow the latest report.
 * React batches reads. Dispatch committed in the layout effect that updates the store mark so only visible
 * remote identities count.
 * A failed remote read leaves stale data in memory. Keep it hidden even during Delete. While idle, retry on
 * each refused save. Later refusals for the same erase can lose edits without another alert.
 */

import { epochOf } from './erase-identity';

/** The store's erase identity, `[eraseEpoch, erasedAt]` as one string (record-session eraseIdentityOf). */
export type EraseIdentity = string;

export type FirstRead = 'pending' | 'shown' | 'failed';

export type Reach = { kind: 'reading'; read: number } | { kind: 'failed' };

interface EraseCommon {
  read: FirstRead;
  shown: EraseIdentity;
  /** Track origin separately. An already counted remote erase leaves pending null. */
  shownBy: 'own' | 'remote';
  /** Only an arrival proves another writer. A read can see our own erase before flush. */
  heard: null | { identity: EraseIdentity; reach: Reach };
  reads: number;
  said: ReadonlySet<EraseIdentity>;
  counted: ReadonlySet<EraseIdentity>;
  /** Remote erase now shown, counted on committed (never own or already counted). */
  pending: EraseIdentity | null;
}
/** `refused` holds the first erase identity under which a save was refused during this erase, or null. */
type Erasing = EraseCommon & { phase: 'erasing'; refused: EraseIdentity | null };
export type EraseState = (EraseCommon & { phase: 'idle' }) | Erasing;

export type EraseEvent =
  | { type: 'own-start' }
  | { type: 'own-end'; identity: EraseIdentity; message: string }
  | { type: 'own-failed'; message: string }
  | { type: 'arrived'; identity: EraseIdentity }
  | { type: 'read'; identity: EraseIdentity }
  | { type: 'refused'; askedUnder: EraseIdentity }
  | { type: 'loaded'; shown: boolean }
  | { type: 'committed'; identity: EraseIdentity }
  | { type: 'read-failed'; id: number };

export type EraseEffect =
  /** Include chat banners and all drafts from the previous erase. */
  | { type: 'clear-drafts' }
  /** Forget the old record on the device and on screen. */
  | { type: 'forget' }
  | { type: 'read'; id: number }
  /** Use the page's refused-save recovery when an erase stops short. */
  | { type: 'reread-refused' }
  | { type: 'count-remote-change' }
  /** Show WRITE_REFUSED before starting the read. */
  | { type: 'alert-refused' }
  | { type: 'say-outcome'; message: string };

export interface Step { state: EraseState; effects: EraseEffect[] }

export function initialEraseState(shown: EraseIdentity): EraseState {
  return { phase: 'idle', read: 'pending', shown, shownBy: 'own', heard: null, reads: 0, said: new Set(), counted: new Set(), pending: null };
}

const replaces = (next: EraseIdentity, prior: EraseIdentity): boolean => next !== prior && epochOf(next) >= epochOf(prior);
const keep = (prior: EraseIdentity | null, next: EraseIdentity): EraseIdentity => (prior !== null && epochOf(next) < epochOf(prior) ? prior : next);
const add = (set: ReadonlySet<EraseIdentity>, identity: EraseIdentity) => new Set([...set, identity]);
const COUNT: EraseEffect = { type: 'count-remote-change' };
const say = (message: string): EraseEffect => ({ type: 'say-outcome', message });
const ended = ({ refused: _refused, ...common }: Erasing): EraseState => ({ ...common, phase: 'idle' });
const settled = (state: EraseState): boolean => state.phase === 'idle' && state.read !== 'pending';
/** Keep the record hidden through Delete. A failed first read has its own notice. */
export const unreachable = (state: EraseState): boolean => state.read === 'shown' && state.heard?.reach.kind === 'failed';
function asked(state: EraseState): { state: EraseState; read: EraseEffect } {
  const id = state.reads + 1;
  const heard = state.heard && { identity: state.heard.identity, reach: { kind: 'reading', read: id } as const };
  return { state: { ...state, reads: id, heard }, read: { type: 'read', id } };
}

/**
 * Announce a winning remote erase before erase() resolves. Echoing the local identity would trigger a
 * needless read and a false remote count.
 */
function ownEnd(state: Erasing, identity: EraseIdentity, message: string): Step {
  const theirs = state.heard?.identity === identity;
  // A higher remote epoch wins during the local erase. Count it when its read finishes.
  const above = state.heard !== null && epochOf(state.heard.identity) > epochOf(identity);
  const shows = replaces(identity, state.shown);
  const counts = theirs && shows && !state.counted.has(identity);
  const next: EraseState = {
    ...ended(state),
    shown: shows ? identity : state.shown,
    shownBy: shows ? (theirs ? 'remote' : 'own') : state.shownBy,
    heard: above ? state.heard : null,
    // Suppress late alerts for saves requested before the erase.
    said: add(state.said, state.shown),
    pending: counts ? identity : shows ? null : state.pending,
  };
  // The local erase delayed the arrival's read. Fetch the winning writer's rows.
  const ask = theirs || above ? asked(next) : null;
  return {
    state: ask?.state ?? next,
    effects: [{ type: 'forget' }, { type: 'clear-drafts' }, ...(ask ? [ask.read] : []), say(message)],
  };
}

export function transition(state: EraseState, event: EraseEvent): Step {
  const same: Step = { state, effects: [] };
  switch (event.type) {
    case 'read': {
      if (state.phase === 'erasing') return same;
      // A completed read proves the store's identity. Even a stale echo must clear.
      const seen = settled(state) && state.heard !== null ? { ...state, heard: null } : state;
      if (!replaces(event.identity, state.shown)) return seen === state ? same : { state: seen, effects: [] };
      // own-end shows this tab's erase first, so a new identity here is remote.
      return {
        state: { ...seen, shown: event.identity, shownBy: 'remote', pending: state.counted.has(event.identity) ? null : event.identity },
        effects: [{ type: 'clear-drafts' }],
      };
    }
    case 'committed':
      if (event.identity !== state.pending) return same;
      return { state: { ...state, pending: null, counted: add(state.counted, event.identity) }, effects: [COUNT] };
    case 'arrived': {
      // Even the same erase can carry new rows from another writer.
      const identity = keep(state.heard?.identity ?? null, event.identity);
      // Until load or erase finishes, a new identity has no read of its own.
      const heard = state.heard?.identity === identity ? state.heard : { identity, reach: { kind: 'reading', read: state.reads } as const };
      const next = { ...state, heard };
      if (!settled(state)) return { state: next, effects: [] };
      const ask = asked(next);
      return { state: ask.state, effects: [ask.read] };
    }
    case 'loaded': {
      if (state.read !== 'pending') return same;
      const next: EraseState = { ...state, read: event.shown ? 'shown' : 'failed' };
      if (state.phase !== 'idle' || state.heard === null) return { state: next, effects: [] };
      const ask = asked(next);
      return { state: ask.state, effects: [ask.read] };
    }
    case 'own-start':
      return state.phase === 'erasing' ? same : { state: { ...state, phase: 'erasing', refused: null }, effects: [] };
    case 'own-end':
      return state.phase === 'erasing' ? ownEnd(state, event.identity, event.message) : same;
    case 'own-failed': {
      // Restore stored values after a refusal. Otherwise a pending list save still needs its original screen.
      if (state.phase !== 'erasing') return same;
      if (state.heard !== null) {
        const ask = asked(ended(state));
        return { state: ask.state, effects: [ask.read, say(event.message)] };
      }
      const read = state.refused !== null ? [{ type: 'reread-refused' } as const] : [];
      return { state: ended(state), effects: [...read, say(event.message)] };
    }
    case 'refused': {
      // A successful erase discards the edit. Only a failed erase needs refusal recovery.
      if (state.phase === 'erasing') return state.refused !== null ? same : { state: { ...state, refused: event.askedUnder }, effects: [] };
      // Retry on every refusal but alert once per erase. A failed read must never retry itself.
      const ask = state.heard === null ? null : asked(state);
      const reread = ask ? [ask.read] : [];
      const next = ask?.state ?? state;
      if (state.said.has(event.askedUnder)) return { state: next, effects: reread };
      return { state: { ...next, said: add(state.said, event.askedUnder) }, effects: [{ type: 'alert-refused' }, ...reread] };
    }
    case 'read-failed': {
      // Identity alone cannot distinguish stale failures when X, Y, X arrive at one epoch.
      const reach = state.heard?.reach;
      if (state.heard === null || reach?.kind !== 'reading' || reach.read !== event.id) return same;
      return { state: { ...state, heard: { identity: state.heard.identity, reach: { kind: 'failed' } } }, effects: [] };
    }
  }
}
