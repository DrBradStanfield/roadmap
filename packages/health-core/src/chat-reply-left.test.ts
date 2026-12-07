/**
 * US-15 AC92: a reply with edits that lands after the person opened another
 * conversation applies them nowhere, and the history file stores one mark on
 * it, `notSaved: 'left'`, at schema version 1. The reducer says when (the left
 * branch of `done`, read before it runs); the session writes the mark; a read
 * keeps only that word; a reload and the merge keep it. Synthetic chat.
 */
import { describe, expect, it } from 'vitest';
import { ChatSession } from './chat-session';
import { mergeChatHistoryFiles, migrateChatHistoryFile, type ChatFileMessage } from './chat-history';
import { initialChatState, repliesLeft, REPLY_LEFT_NOT_SAVED, transition, type ChatState, type Key, type Msg, type SendResult } from './chat-turn';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import type { RecordHost } from './record-host';

const T0 = '2026-12-02T10:00:00.000Z';
const q: Msg = { id: 'temp-n1', role: 'user', content: 'synthetic question', createdAt: T0 };
const S: ChatState = { ...initialChatState({ erase: 'E0', moving: 'none' }), shown: { key: 'thread:A', id: 'A', opening: 1 }, messages: [q] };
const RES: SendResult = { conversationId: 'A', messageId: null, content: 'synthetic answer' };
const EDITS: SendResult = { ...RES, proposedEdits: [{ kind: 'field', field: 'weightKg', displayValue: 80, unitSystem: 'si', date: null }] };
const REFUSED: SendResult = { ...RES, editRefusals: [{ part: 'review', words: 'not read' }] };
/** Turn 1, asked from `key`, while thread A is shown. */
const sending = (key: Key): ChatState => ({
  ...S, seq: { ...S.seq, turn: 1 },
  turn: { phase: 'sending', turn: 1, nonce: 'n1', asked: { key, erase: 'E0' }, convId: 'B', question: q, before: [] },
});

describe('US-15 AC92: repliesLeft, the left branch of done read before it runs', () => {
  it('the words are the approved ones, exactly', () => {
    expect(REPLY_LEFT_NOT_SAVED).toBe('Not saved: you opened another conversation before this reply arrived.');
  });
  it.each([
    ['edits, its thread left', sending('thread:B'), 1, EDITS, 'left'],
    ['edits, asked from a new chat since left', sending('new:0'), 1, EDITS, 'left'],
    ['refused edits only, thread left: nothing it could apply was lost', sending('thread:B'), 1, REFUSED, undefined],
    ['no edits, thread left', sending('thread:B'), 1, RES, undefined],
    ['edits, its thread still shown', sending('thread:A'), 1, EDITS, undefined],
    ['edits, another turn', sending('thread:B'), 2, EDITS, undefined],
    ['edits, no turn in flight', S, 1, EDITS, undefined],
    ['edits, the turn orphaned by an erase', { ...S, seq: { ...S.seq, turn: 1 }, turn: { phase: 'orphaned', turn: 1, asked: { key: 'thread:B', erase: 'E0' }, by: 'own' } } as ChatState, 1, EDITS, undefined],
  ] as const)('%s', (_name, s, turn, r, want) => {
    expect(repliesLeft(s, turn, r)).toBe(want);
  });
  it('agrees with done: a left reply with edits takes them as not stayed, and is not drawn', () => {
    const s = sending('thread:B');
    expect(repliesLeft(s, 1, EDITS)).toBe('left');
    const { state, effects } = transition(s, { type: 'done', turn: 1, now: T0, result: EDITS });
    expect(effects).toContainEqual(expect.objectContaining({ type: 'take-edits', stayed: false }));
    expect(state.messages).toEqual(S.messages);
  });
});

const cloudHost = (store: MemoryAdapter) => ({
  store, deviceId: () => 'phone', clock: { now: () => Date.parse(T0) }, timers: { set: () => 0, clear: () => {} },
  remoteChanged: () => {}, failureCause: () => 'other', report: () => {}, clearOffFileData: () => {},
  clearedErase: () => null, noteCleared: () => {}, tier: 'cloud',
  mirror: { adapter: new MemoryAdapter(), pending: { get: () => false, set: () => {}, clear: () => {} }, writesStopped: () => false, wipe: async () => {}, opened: () => {} },
}) as unknown as RecordHost;
const exchange = { conversationId: 'c1', isNew: true, userText: 'synthetic question', assistantText: 'synthetic answer', assistantMessageId: 'assistant-n1' };
const storedTurns = async (cloud: MemoryCloud) => {
  const body = (await new MemoryAdapter(cloud).read('chat-history.json')).body as { schemaVersion: number; conversations: Array<{ messages: unknown[] }> };
  return { version: body.schemaVersion, messages: body.conversations[0].messages };
};

describe('US-15 AC92: the stored mark', () => {
  it('is written on the reply only, at schema version 1, and read back after a reload', async () => {
    const cloud = new MemoryCloud();
    const s = await ChatSession.open(cloudHost(new MemoryAdapter(cloud)));
    expect(await s.recordExchange({ ...exchange, notSaved: 'left' })).toEqual([{ id: 'assistant-n1', state: 'saved' }]);
    const { version, messages } = await storedTurns(cloud);
    expect(version).toBe(1);
    expect(messages).toEqual([
      { id: expect.any(String), role: 'user', content: 'synthetic question', createdAt: T0 },
      { id: 'assistant-n1', role: 'assistant', content: 'synthetic answer', createdAt: T0, notSaved: 'left' },
    ]);
    const again = await ChatSession.open(cloudHost(new MemoryAdapter(cloud)));
    expect(again.getMessages('c1').map((m) => [m.role, m.notSaved])).toEqual([['user', undefined], ['assistant', 'left']]);
  });

  it('control: a reply with no mark is written without the field, as before', async () => {
    const cloud = new MemoryCloud();
    const s = await ChatSession.open(cloudHost(new MemoryAdapter(cloud)));
    await s.recordExchange(exchange);
    expect((await storedTurns(cloud)).messages[1]).not.toHaveProperty('notSaved');
  });

  it('a value that is not a string is dropped on read; the turn and its other fields are kept', () => {
    const ctx = { deviceId: 'd', now: T0 };
    const turnWith = (notSaved: unknown) => ({ id: 'a-1', role: 'assistant', content: 'a1', createdAt: T0, future: 1, notSaved });
    for (const value of [1, true, null, { x: 1 }, ['left']]) {
      const raw = { schemaVersion: 1, conversations: [{ id: 'c1', title: 't', createdAt: T0, updatedAt: T0, messages: [turnWith(value)] }] };
      expect(migrateChatHistoryFile(raw, ctx).conversations[0].messages).toEqual([{ id: 'a-1', role: 'assistant', content: 'a1', createdAt: T0, future: 1 }]);
    }
  });

  it("any string is kept whole on read, a later build's word too, in place among the fields", () => {
    const ctx = { deviceId: 'd', now: T0 };
    for (const word of ['left', 'later-word', '']) {
      const turn = { id: 'a-1', role: 'assistant', content: 'a1', createdAt: T0, notSaved: word, future: 1 };
      const raw = { schemaVersion: 1, conversations: [{ id: 'c1', title: 't', createdAt: T0, updatedAt: T0, messages: [turn] }] };
      const [read] = migrateChatHistoryFile(raw, ctx).conversations[0].messages;
      expect(JSON.stringify(read)).toBe(JSON.stringify(turn));
    }
  });

  it("a later build's word survives a merge and a rewrite by recordExchange, byte for byte", async () => {
    const cloud = new MemoryCloud();
    const later = { id: 'a-0', role: 'assistant', content: 'a0', createdAt: '2026-12-01T10:00:00.000Z', notSaved: 'later-word' };
    const stored = { schemaVersion: 1, meta: { createdAt: T0, updatedAt: T0, lastDeviceId: 'other', lamport: 1 },
      conversations: [{ id: 'c1', title: 't', createdAt: T0, updatedAt: T0, messages: [later] }] };
    await new MemoryAdapter(cloud).write('chat-history.json', stored, null);
    const s = await ChatSession.open(cloudHost(new MemoryAdapter(cloud)));
    await s.recordExchange({ ...exchange, isNew: false });
    const { messages } = await storedTurns(cloud);
    expect(messages).toHaveLength(3);
    expect(JSON.stringify(messages[0])).toBe(JSON.stringify(later));
    const ctx = { deviceId: 'd', now: T0 };
    const file = migrateChatHistoryFile(structuredClone(stored), ctx);
    expect(mergeChatHistoryFiles(file, migrateChatHistoryFile(structuredClone(stored), ctx), ctx).conversations[0].messages).toEqual([later]);
  });

  describe('the cross-device merge', () => {
    const ctx = { deviceId: 'd', now: T0 };
    const marked: ChatFileMessage = { id: 'a-1', role: 'assistant', content: 'a1', createdAt: T0, notSaved: 'left' };
    const plain: ChatFileMessage = { id: 'a-1', role: 'assistant', content: 'a1', createdAt: T0 };
    const fileWith = (m: ChatFileMessage) => migrateChatHistoryFile(
      { schemaVersion: 1, meta: { createdAt: T0, updatedAt: T0, lastDeviceId: 'd', lamport: 1 }, conversations: [{ id: 'c1', title: 't', createdAt: T0, updatedAt: T0, messages: [m] }] }, ctx);
    const merged = (local: ChatFileMessage, remote: ChatFileMessage) => mergeChatHistoryFiles(fileWith(local), fileWith(remote), ctx);

    it('keeps the mark when both copies carry it, either way round, at version 1', () => {
      expect(merged(marked, marked).conversations[0].messages).toEqual([marked]);
      expect(merged(marked, marked).schemaVersion).toBe(1);
    });

    it('two copies of one message, one marked and one not: the remote copy wins, as for every field of a message', () => {
      // A message is written once by the device that minted its id, and every reader keeps it whole, so the two copies
      // never differ in practice. The merge keeps the first copy it meets by id: the remote file's.
      expect(merged(plain, marked).conversations[0].messages).toEqual([marked]);
      expect(merged(marked, plain).conversations[0].messages).toEqual([plain]);
    });
  });
});
