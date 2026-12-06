/**
 * US-15 AC89: the chat-history save of each reply, as the chat-turn reducer holds it. One event,
 * `history-settled { changes }`: `saved` deletes the reply's mark, `held` and `lost` set it; any `saved` reads a
 * failed History list again; an erase shown clears every mark. A mark is kept by reply id, on screen or not.
 * Every row of the table: each change from each mark, each List column, each Turn phase.
 */
import { describe, expect, it } from 'vitest';
import type { SaveChange } from './chat-save';
import { initialChatState, transition, withSaves, type ChatEvent, type ChatState, type Effect, type List, type Msg, type Turn } from './chat-turn';

const T0 = '2026-12-02T00:00:00.000Z';
const m1: Msg = { id: 'm1', role: 'user', content: 'old', createdAt: T0 };
const S: ChatState = {
  ...initialChatState({ erase: 'E0', moving: 'none' }),
  shown: { key: 'thread:A', id: 'A', opening: 2 }, messages: [m1], conversations: [{ id: 'A', title: 'A' }],
  seq: { key: 0, opening: 2, turn: 0, read: 3 },
};
const settled = (...changes: SaveChange[]): ChatEvent => ({ type: 'history-settled', changes });
const at = (saves: ChatState['saves']): ChatState => ({ ...S, saves });

describe('US-15 AC89: history-settled, each change from each mark', () => {
  type Mark = 'none' | 'held' | 'lost';
  const marks: Record<Mark, ChatState['saves']> = { none: {}, held: { r1: 'held' }, lost: { r1: 'lost' } };
  const rows: Array<[Mark, SaveChange['state'], ChatState['saves']]> = [
    ['none', 'saved', {}], ['none', 'held', { r1: 'held' }], ['none', 'lost', { r1: 'lost' }],
    ['held', 'saved', {}], ['held', 'held', { r1: 'held' }], ['held', 'lost', { r1: 'lost' }],
    ['lost', 'saved', {}], ['lost', 'held', { r1: 'held' }], ['lost', 'lost', { r1: 'lost' }],
  ];
  it.each(rows)('mark %s + %s → %j, and nothing else in the state moves', (from, state, want) => {
    const next = transition(at(marks[from]), settled({ id: 'r1', state })).state;
    expect(next).toEqual({ ...S, saves: want });
  });

  it('one answer carries changes for other replies: each is applied, a later reply\'s saved clears only its own', () => {
    const s0 = at({ r1: 'held', r2: 'held' });
    const { state } = transition(s0, settled({ id: 'r2', state: 'saved' }, { id: 'r3', state: 'held' }));
    expect(state.saves).toEqual({ r1: 'held', r3: 'held' });
  });

  it('a mark is kept for a reply not on screen (no "is it shown" guard)', () => {
    expect(transition(S, settled({ id: 'elsewhere', state: 'lost' })).state.saves).toEqual({ elsewhere: 'lost' });
  });

  it('no changes: the same state, no effects', () => {
    expect(transition(S, settled())).toEqual({ state: S, effects: [] });
  });

  it('the input state is not mutated', () => {
    const s0 = at({ r1: 'held' });
    transition(s0, settled({ id: 'r1', state: 'saved' }));
    expect(s0.saves).toEqual({ r1: 'held' });
  });
});

describe('US-15 AC89 (AC84 rewritten): a saved change reads a failed History list again', () => {
  type ListCol = 'unread' | 'waiting' | 'reading' | 'read' | 'failed';
  const LISTS: Record<ListCol, List> = { unread: { phase: 'unread' }, waiting: { phase: 'waiting', autoOpen: false }, reading: { phase: 'reading', read: 3, autoOpen: false }, read: { phase: 'read' }, failed: { phase: 'failed' } };
  const cols = Object.keys(LISTS) as ListCol[];
  it.each(cols)('saved × List %s', (col) => {
    const { state, effects } = transition({ ...S, list: LISTS[col] }, settled({ id: 'r1', state: 'saved' }));
    if (col === 'failed') {
      expect(state.list).toEqual({ phase: 'reading', read: 4, autoOpen: false });
      expect(effects).toEqual([{ type: 'read-list', read: 4 }]);
    } else {
      expect(state.list).toEqual(LISTS[col]);
      expect(effects).toEqual([]);
    }
  });
  it.each(cols.flatMap((c) => (['held', 'lost'] as const).map((st) => [c, st] as const)))('%s × List %s: reads nothing (the save did not get through)', (col, st) => {
    const { state, effects } = transition({ ...S, list: LISTS[col] }, settled({ id: 'r1', state: st }));
    expect(state.list).toEqual(LISTS[col]);
    expect(effects).toEqual([]);
  });
  it('saved × List failed, an erase moving: waits, then reads when the erase ends', () => {
    const s0: ChatState = { ...S, list: { phase: 'failed' }, erase: { shown: 'E0', moving: 'own' } };
    const { state, effects } = transition(s0, settled({ id: 'r1', state: 'saved' }));
    expect(state.list).toEqual({ phase: 'waiting', autoOpen: false });
    expect(effects).toEqual([]);
    expect(transition(state, { type: 'erase-state', moving: 'none' }).effects).toEqual([{ type: 'read-list', read: 4 }]);
  });
  it('a held then a saved in one answer still reads the list', () => {
    const { effects } = transition({ ...S, list: { phase: 'failed' } }, settled({ id: 'r1', state: 'held' }, { id: 'r2', state: 'saved' }));
    expect(effects).toEqual([{ type: 'read-list', read: 4 }]);
  });
  it('a reply landing (done) on a failed list still reads it again, as AC84 says; its save, saved, reads again if that read failed', () => {
    const q: Msg = { id: 'temp-n1', role: 'user', content: 'hi', createdAt: T0 };
    const t: Turn = { phase: 'sending', turn: 1, nonce: 'n1', asked: { key: 'thread:A', erase: 'E0' }, convId: 'A', question: q, before: [m1] };
    const s0: ChatState = { ...S, list: { phase: 'failed' }, seq: { ...S.seq, turn: 1 }, turn: t, messages: [m1, q] };
    const landed = transition(s0, { type: 'done', turn: 1, now: T0, result: { conversationId: 'A', messageId: 'r1', content: 'a' } });
    expect(landed.effects.filter((f) => f.type === 'read-list')).toEqual([{ type: 'read-list', read: 4 }]);
    const failedAgain = transition(landed.state, { type: 'list-landed', read: 4, conversations: null }).state;
    expect(transition(failedAgain, settled({ id: 'r1', state: 'saved' })).effects).toEqual([{ type: 'read-list', read: 5 }]);
  });
});

describe('US-15 AC89: marks and the other events', () => {
  const ES: ChatEvent = { type: 'erase-shown', erase: 'E1', by: 'own' };
  it('erase-shown to a new erase clears every mark', () => {
    expect(transition(at({ r1: 'held', r2: 'lost' }), ES).state.saves).toEqual({});
  });
  it('erase-shown of the erase already shown keeps them', () => {
    const s0 = at({ r1: 'held' });
    expect(transition(s0, { ...ES, erase: 'E0' }).state.saves).toEqual({ r1: 'held' });
  });
  it.each<[string, ChatEvent]>([
    ['open-thread', { type: 'open-thread', id: 'A' }],
    ['new-chat', { type: 'new-chat' }],
    ['mirror-state', { type: 'mirror-state', payload: { conversations: [], activeConversationId: 'B', messages: [], error: null } }],
    ['load-landed', { type: 'load-landed', opening: 2, id: 'A', turns: [m1] }],
    ['thread-gone', { type: 'thread-gone', id: 'A', tell: false }],
  ])('%s keeps the marks: a reopened thread still shows its line', (_, e) => {
    expect(transition(at({ r1: 'lost' }), e).state.saves).toEqual({ r1: 'lost' });
  });
  it.each(['idle', 'sending', 'orphaned'] as const)('history-settled × Turn %s: the turn is the same', (phase) => {
    const q: Msg = { id: 'temp-n1', role: 'user', content: 'hi', createdAt: T0 };
    const turns: Record<typeof phase, Turn> = {
      idle: { phase: 'idle' },
      sending: { phase: 'sending', turn: 1, nonce: 'n1', asked: { key: 'thread:A', erase: 'E0' }, convId: 'A', question: q, before: [m1] },
      orphaned: { phase: 'orphaned', turn: 1, asked: { key: 'thread:A', erase: 'E0' }, by: 'own' },
    };
    const { state, effects } = transition({ ...S, turn: turns[phase] }, settled({ id: 'r1', state: 'held' }));
    expect(state.turn).toEqual(turns[phase]);
    expect(effects).toEqual([]);
  });
});

describe('US-15 AC89: one id per reply', () => {
  const SEND: ChatEvent = { type: 'send', text: 'hi', online: true, othersBusy: false, now: T0, nonce: 'n1' };
  it('the request names the reply before it is sent, and a reply with no server id is shown under that name', () => {
    const sent = transition(S, SEND);
    const request = sent.effects.find((f): f is Extract<Effect, { type: 'request' }> => f.type === 'request')!;
    expect(request.replyId).toBe('assistant-n1');
    const { state } = transition(sent.state, { type: 'done', turn: 1, now: T0, result: { conversationId: 'A', messageId: null, content: 'a' } });
    expect(state.messages.at(-1)!.id).toBe(request.replyId);
  });
  it('a server id still names the reply', () => {
    const sent = transition(S, SEND).state;
    const { state } = transition(sent, { type: 'done', turn: 1, now: T0, result: { conversationId: 'A', messageId: 'srv-1', content: 'a' } });
    expect(state.messages.at(-1)!.id).toBe('srv-1');
  });
});

describe('US-15 AC89: withSaves, the shown messages with their marks', () => {
  const a1: Msg = { id: 'r1', role: 'assistant', content: 'a', createdAt: T0 };
  const a2: Msg = { id: 'r2', role: 'assistant', content: 'b', createdAt: T0 };
  it('marks each reply in the map, by id, and no other message', () => {
    expect(withSaves([m1, a1, a2], { r1: 'held', m1: 'lost' })).toEqual([m1, { ...a1, historySave: 'held' }, a2]);
  });
  it('no marks: the same array, so nothing redraws', () => {
    const ms = [m1, a1];
    expect(withSaves(ms, {})).toBe(ms);
  });
});
