/**
 * The chat-turn reducer over random event sequences (design page §7 item 1).
 * A seeded PRNG (mulberry32), no dependency: ~500 sequences of 1-40 events,
 * landings sometimes current and sometimes stale. Six invariants (plus N2: no request
 * while the load is not none) after every step; a failure prints the seed and the sequence. Reachability counts prove
 * the generator visits the states the invariants are about (PR 1349 R5).
 */
import { describe, expect, it } from 'vitest';
import {
  initialChatState, isLocalSender, showsPending, transition,
  type ChatEvent, type ChatState, type Conv, type Effect, type Msg,
} from './chat-turn';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const IDS = ['A', 'B', 'C'];
const ERASES = ['E0', 'E1', 'E2'];
const UNREAD = 'unread-post';
const msg = (id: string): Msg => ({ id, role: 'assistant', content: id, createdAt: 'T' });
const convs = (ids: string[]): Conv[] => ids.map((id) => ({ id, title: id }));

/** One event, weighted, with landings carrying the current number about half the time. */
function genEvent(r: () => number, s: ChatState, guest: boolean): ChatEvent {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const coin = (p: number) => r() < p;
  const turnNo = s.turn.phase !== 'idle' && coin(0.7) ? s.turn.turn : Math.floor(r() * (s.seq.turn + 2));
  const kinds: Array<[number, () => ChatEvent]> = [
    [10, () => ({ type: 'send', text: pick(['hi', 'hi', 'hi', '', '  ', 'x'.repeat(8001)]), online: coin(0.9), othersBusy: coin(0.1), now: 'T', nonce: String(r()) })],
    [10, () => ({ type: 'delta', turn: turnNo, delta: coin(0.2) ? { type: 'sources', titles: ['s'] } : { type: pick(['text', 'thinking', 'status'] as const), text: 't' } })],
    [8, () => ({ type: 'done', turn: turnNo, now: 'T', result: {
      conversationId: pick(IDS), messageId: coin(0.5) ? 'r' : null, content: 'a', isFallback: coin(0.1),
      editRefusals: coin(0.5) ? [{ part: 'review', words: 'w' }] : undefined, subscriptionCard: coin(0.2) ? { c: 1 } : undefined,
    } })],
    [4, () => ({ type: 'failed', turn: turnNo, message: 'f', boxEmpty: coin(0.5) })],
    [6, () => ({ type: 'open-thread', id: pick(IDS) })],
    [4, () => ({ type: 'new-chat' })],
    [4, () => {
      // R1: a post from a tab that has not read its thread carries turns no tab may show or send (UNREAD).
      const loaded = coin(0.3) ? undefined : coin(0.6);
      return { type: 'mirror-state', payload: {
        conversations: convs(IDS.filter(() => coin(0.5))), activeConversationId: coin(0.3) ? null : pick(IDS), messages: [msg(loaded === false ? UNREAD : 'mm')], error: null,
        ...(coin(0.3) ? {} : { erase: coin(0.6) ? s.erase.shown : pick(ERASES) }), ...(loaded === undefined ? {} : { loaded }),
      } };
    }],
    [2, () => ({ type: 'mirror-new' })],
    [3, () => ({ type: 'thread-gone', id: pick(IDS), tell: coin(0.5) })],
    [5, () => ({ type: 'erase-state', moving: pick(['none', 'own', 'remote'] as const) })],
    [4, () => ({ type: 'erase-shown', erase: coin(0.2) ? s.erase.shown : pick(ERASES), by: pick(['own', 'remote'] as const) })],
    [5, () => ({ type: 'list-wanted', guest })],
    [6, () => ({
      type: 'list-landed', read: s.list.phase === 'reading' && coin(0.6) ? s.list.read : Math.floor(r() * (s.seq.read + 2)),
      conversations: coin(0.2) ? null : convs(IDS.filter(() => coin(0.5))),
    })],
    [6, () => {
      const current = s.load.phase === 'loading' && coin(0.6);
      return {
        type: 'load-landed', opening: current && s.load.phase === 'loading' ? s.load.opening : Math.floor(r() * (s.seq.opening + 2)),
        id: current && s.load.phase === 'loading' ? s.load.id : pick(IDS), turns: coin(0.2) ? null : [msg('L')],
      };
    }],
    [5, () => { // N2: a failed read, current about half the time, else stale (an older opening or another thread)
      const current = s.load.phase === 'loading' && coin(0.6);
      return {
        type: 'load-failed', opening: current && s.load.phase === 'loading' ? s.load.opening : Math.floor(r() * (s.seq.opening + 2)),
        id: current && s.load.phase === 'loading' ? s.load.id : pick(IDS),
      };
    }],
    [2, () => ({ type: 'dismiss' })],
    // US-15 AC89: what a history save said, of one to three replies, on screen or not.
    [5, () => ({ type: 'history-settled', changes: ['r', 'q', 'mm'].filter(() => coin(0.5)).map((id) => ({ id, state: pick(['saved', 'held', 'lost'] as const) })) })],
    // US-15 AC84, AC89: on a failed list, a current reply, a save that got through or a current thread read, each of
    // which reads it again. Weight 0 elsewhere, so sequences that never hold a failed list are unchanged.
    [s.list.phase === 'failed' ? 8 : 0, (): ChatEvent => {
      if (s.turn.phase !== 'idle' && coin(0.6)) return { type: 'done', turn: s.turn.turn, now: 'T', result: { conversationId: pick(IDS), messageId: 'r', content: 'a' } };
      if (s.turn.phase === 'idle' && coin(0.5)) return { type: 'send', text: 'hi', online: true, othersBusy: false, now: 'T', nonce: String(r()) };
      if (s.load.phase === 'loading' && coin(0.5)) return { type: 'load-landed', opening: s.load.opening, id: s.load.id, turns: [msg('L')] };
      return { type: 'history-settled', changes: [{ id: 'r', state: 'saved' }] };
    }],
    // A current read that fails, so a failed list is held often enough for the kind above to act on.
    [s.list.phase === 'reading' ? 4 : 0, (): ChatEvent => ({ type: 'list-landed', read: s.list.phase === 'reading' ? s.list.read : 0, conversations: null })],
  ];
  let w = r() * kinds.reduce((n, [k]) => n + k, 0);
  for (const [k, make] of kinds) if ((w -= k) < 0) return make();
  return kinds[0][1]();
}

const LANDINGS = new Set(['delta', 'done', 'failed', 'list-landed', 'load-landed', 'load-failed']);
const isCurrent = (s: ChatState, e: ChatEvent): boolean => {
  if (e.type === 'delta' || e.type === 'done' || e.type === 'failed') return s.turn.phase !== 'idle' && s.turn.turn === e.turn;
  if (e.type === 'list-landed') return s.list.phase === 'reading' && s.list.read === e.read;
  if (e.type === 'load-landed' || e.type === 'load-failed') return s.load.phase === 'loading' && s.load.opening === e.opening && s.load.id === e.id;
  return true;
};
/** Key-order-free JSON, to compare a state with one built here. */
const canon = (v: unknown) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
/** The person moved: a pending guest auto-open is off (the reducer's `settled`, Q7). */
const settledList = (s: ChatState): ChatState['list'] => (s.list.phase === 'reading' || s.list.phase === 'waiting' ? { ...s.list, autoOpen: false } : s.list);
/** A stale 404: the thread leaves the list, and if shown, the fresh-chat reset (AC6a, R8), which settles the list. Nothing else changes. */
function afterStale404(prev: ChatState, id: string): [ChatState, Effect[]] {
  const dropped: ChatState = { ...prev, conversations: prev.conversations.filter((c) => c.id !== id) };
  if (prev.shown.id !== id) return [dropped, []];
  const seq = { ...prev.seq, key: prev.seq.key + 1, opening: prev.seq.opening + 1 };
  return [{ ...dropped, list: settledList(prev), seq, shown: { key: `new:${seq.key}`, id: null, opening: seq.opening }, messages: [], error: null, notice: 'none', load: { phase: 'none' } }, [{ type: 'edits-leave' }]];
}
/** A send the reducer would take, but for the shown thread still loading or failed to (PR 1349 D, N2). */
const sendWhileLoading = (s: ChatState, e: ChatEvent) => e.type === 'send' && s.load.phase !== 'none' && s.turn.phase === 'idle'
  && s.erase.moving === 'none' && !e.othersBusy && e.online && e.text.trim().length > 0 && e.text.trim().length <= 8000;
/** An event that shows the history answers, on a failed list: a current reply not orphaned, or a current thread read
 *  with turns (US-15 AC84), or a save that got through (AC89). */
const relistsOn = (s: ChatState, e: ChatEvent): boolean => s.list.phase === 'failed' && isCurrent(s, e)
  && ((e.type === 'done' && s.turn.phase !== 'orphaned') || (e.type === 'load-landed' && e.turns !== null)
    || (e.type === 'history-settled' && e.changes.some((c) => c.state === 'saved')));
/** Events that may read the list: the landings and a history save's answer. */
const readsOn = (e: ChatEvent): boolean => LANDINGS.has(e.type) || e.type === 'history-settled';
const count = (fx: Effect[], type: Effect['type']) => fx.filter((f) => f.type === type).length;

/** Returns the broken invariant's description, or null. */
function check(prev: ChatState, e: ChatEvent, next: ChatState, fx: Effect[], lastMoving: string): string | null {
  // 1. The pending reply or the indicator only under the chat and erase that asked.
  if (showsPending(next) || isLocalSender(next)) {
    const t = next.turn;
    if (t.phase === 'idle' || t.phase === 'orphaned' || t.asked.key !== next.shown.key || t.asked.erase !== next.erase.shown) return 'I1: pending/indicator off its chat or erase';
  }
  // 2. take-edits stayed only under the asking chat and erase (orphaned{own} excepted).
  for (const f of fx) {
    if (f.type !== 'take-edits' || !f.stayed) continue;
    const t = prev.turn;
    if (t.phase === 'idle' || t.asked.key !== prev.shown.key) return 'I2: stayed with a different key';
    if (t.asked.erase !== prev.erase.shown && !(t.phase === 'orphaned' && t.by === 'own')) return 'I2: stayed with a different erase';
  }
  // 3. One request, list read and load current; each minted one is the state's; a stale landing changes nothing.
  if (count(fx, 'request') > 1 || count(fx, 'read-list') > 1 || count(fx, 'read-turns') > 1) return 'I3: two reads or requests in one step';
  for (const f of fx) {
    if (f.type === 'request' && (prev.turn.phase !== 'idle' || next.turn.phase !== 'sending' || next.turn.turn !== f.turn)) return 'I3: request not the turn in flight';
    if (f.type === 'read-list' && (next.list.phase !== 'reading' || next.list.read !== f.read)) return 'I3: read-list not the current read';
    if (f.type === 'read-turns' && (next.load.phase !== 'loading' || next.load.opening !== f.opening || next.load.id !== f.id)) return 'I3: read-turns not the current load';
  }
  if (e.type === 'load-landed' && e.turns === null && !isCurrent(prev, e)) {
    const [want, wantFx] = afterStale404(prev, e.id);
    if (canon(next) !== canon(want) || canon(fx) !== canon(wantFx)) return 'I3: a stale 404 changed more than the list and the fresh-chat reset';
  } else if (LANDINGS.has(e.type) && !isCurrent(prev, e) && (JSON.stringify(next) !== JSON.stringify(prev) || fx.length > 0)) return 'I3: a stale landing changed state';
  if (sendWhileLoading(prev, e) && (next !== prev || fx.length > 0)) return 'D: a send while the shown thread loads was taken';
  // N2: a send never carries a history it failed (or has yet) to read.
  if (count(fx, 'request') > 0 && (prev.load.phase !== 'none' || next.load.phase !== 'none')) return 'N2: a request while the load is not none';
  // R1: turns from a post whose thread was not read are never shown, nor sent as a history.
  const unread = (ms: Msg[]) => ms.some((m) => m.id === UNREAD);
  if (unread(next.messages) || fx.some((f) => f.type === 'request' && unread(f.history))) return 'R1: turns from an unread post shown or sent';
  // 4. No landing or save answer ever sends a request. A list read on one only re-reads a failed list, and only on a
  // current reply (not orphaned), a current thread read with turns (US-15 AC84) or a save that got through (AC89),
  // with no erase moving; during an erase it leaves the list waiting instead. Every other one reads nothing.
  if (readsOn(e) && count(fx, 'request') > 0) return 'I4: a landing sent a request';
  const proves = relistsOn(prev, e);
  if (readsOn(e) && count(fx, 'read-list') > 0 && !(proves && prev.erase.moving === 'none')) return 'I4: a landing read the list';
  if (proves && prev.erase.moving !== 'none' && next.list.phase !== 'waiting') return 'I4: a re-read during an erase did not wait';
  if ((e.type === 'load-landed' || e.type === 'load-failed') && count(fx, 'read-turns') > 0) return 'I4: a load landing re-asked';
  // A load is only ever for the shown chat (so send's refusal and loadLanded need no other case).
  if (next.load.phase !== 'none' && (next.load.id !== next.shown.id || next.load.opening !== next.shown.opening)) return 'Load: loading (or failed) a chat not shown';
  // 5. moving is the last erase-state's, and nothing else moves it.
  if (next.erase.moving !== lastMoving) return 'I5: moving is not the last erase-state';
  // 6. Reply marks (US-15 AC89): a save answer sets each change (saved deletes) and nothing else in the state; a new
  // erase shown clears them; no other event moves them.
  if (e.type === 'history-settled') {
    const want = { ...prev.saves };
    for (const c of e.changes) { if (c.state === 'saved') delete want[c.id]; else want[c.id] = c.state; }
    if (canon(next.saves) !== canon(want)) return 'I6: a save answer set the marks wrong';
    if (canon({ ...next, saves: null, list: null, seq: null }) !== canon({ ...prev, saves: null, list: null, seq: null })) return 'I6: a save answer changed more than marks and the list';
  } else if (e.type === 'erase-shown' && e.erase !== prev.erase.shown) {
    if (Object.keys(next.saves).length > 0) return 'I6: a new erase kept marks';
  } else if (next.saves !== prev.saves) return 'I6: marks moved on another event';
  return null;
}

describe('chat-turn property: six invariants over random sequences (§7 item 1)', () => {
  it('holds for 500 seeded sequences of 1-40 events', () => {
    let steps = 0;
    const seen = {
      orphanedOwn: 0, orphanedRemote: 0, listWaiting: 0, staleLoadingLanding: 0, guestAutoOpen: 0, sendRefusedWhileLoading: 0, guestWantedAfterMove: 0,
      loadFailed: 0, staleLoadFailed: 0, sendRefusedWhileFailed: 0, unreadMirrorOpened: 0, relistAfterFailed: 0,
      relistOnSave: 0, doneOnFailedList: 0, marked: 0, marksErased: 0,
    };
    for (let seed = 1; seed <= 500; seed++) {
      const r = mulberry32(seed);
      const initialMoving = (['none', 'none', 'own', 'remote'] as const)[seed % 4];
      const guest = seed % 3 === 0;
      let s = initialChatState({ erase: 'E0', moving: initialMoving, ...(seed % 7 === 0 ? { conversations: convs(['A']) } : {}) });
      let lastMoving: string = initialMoving;
      const events: ChatEvent[] = [];
      const n = 1 + Math.floor(r() * 40);
      for (let i = 0; i < n; i++) {
        const e = genEvent(r, s, guest);
        events.push(e);
        const before = JSON.stringify(s);
        const { state, effects } = transition(s, e);
        if (e.type === 'erase-state') lastMoving = e.moving;
        const broken = JSON.stringify(s) !== before ? 'purity: the input state was mutated' : check(s, e, state, effects, lastMoving);
        if (broken) {
          throw new Error(`${broken}\nseed ${seed}, step ${i}\nevents: ${JSON.stringify(events)}\nprev: ${before}\nnext: ${JSON.stringify(state)}\neffects: ${JSON.stringify(effects)}`);
        }
        if (state.turn.phase === 'orphaned') seen[state.turn.by === 'own' ? 'orphanedOwn' : 'orphanedRemote']++;
        if (state.list.phase === 'waiting') seen.listWaiting++;
        if (e.type === 'load-landed' && e.turns && s.load.phase === 'loading' && !isCurrent(s, e)) seen.staleLoadingLanding++;
        if (e.type === 'list-landed' && effects.some((f) => f.type === 'read-turns')) seen.guestAutoOpen++;
        if (sendWhileLoading(s, e)) seen[s.load.phase === 'failed' ? 'sendRefusedWhileFailed' : 'sendRefusedWhileLoading']++;
        if (e.type === 'load-failed' && isCurrent(s, e)) seen.loadFailed++;
        if (e.type === 'mirror-state' && e.payload.loaded === false && effects.some((f) => f.type === 'read-turns')) seen.unreadMirrorOpened++;
        if (e.type === 'load-failed' && !isCurrent(s, e)) seen.staleLoadFailed++;
        if (readsOn(e) && s.list.phase === 'failed' && effects.some((f) => f.type === 'read-list')) seen.relistAfterFailed++;
        if (e.type === 'history-settled' && s.list.phase === 'failed' && effects.some((f) => f.type === 'read-list')) seen.relistOnSave++;
        if (e.type === 'done' && isCurrent(s, e) && s.list.phase === 'failed') seen.doneOnFailedList++;
        if (Object.keys(state.saves).length > 0) seen.marked++;
        if (e.type === 'erase-shown' && Object.keys(s.saves).length > 0 && Object.keys(state.saves).length === 0) seen.marksErased++;
        // Codex on PR 1349: a guest who sent or opened a chat before the first read was wanted never auto-opens (Q7).
        if (e.type === 'list-wanted' && e.guest && s.list.phase === 'unread' && (s.shown.key !== 'new:0' || s.turn.phase !== 'idle' || s.messages.length > 0)) {
          seen.guestWantedAfterMove++;
          if ((state.list.phase === 'reading' || state.list.phase === 'waiting') && state.list.autoOpen) throw new Error(`Q7: auto-open after the person moved\nseed ${seed}, step ${i}\nevents: ${JSON.stringify(events)}`);
        }
        s = state;
        steps++;
      }
    }
    expect(steps).toBeGreaterThan(5000);
    for (const [name, n] of Object.entries(seen)) expect([name, n > 0]).toEqual([name, true]);
  });
});
