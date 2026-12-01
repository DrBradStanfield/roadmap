/**
 * US-15 AC89: the web now names a reply with no server id `assistant-<nonce>` (the screen's name) where the session
 * minted `a-<time>`. Ids are opaque: an older file's ids, and a file mixing old and new ids, load, merge and show as
 * before. Synthetic conversations; a memory cloud.
 */
import { describe, expect, it } from 'vitest';
import { ChatSession } from './chat-session';
import { migrateChatHistoryFile } from './chat-history';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import type { RecordHost } from './record-host';
import { initialChatState, transition, withSaves } from './chat-turn';

let clock = Date.parse('2026-12-02T10:00:00.000Z');
const host = (store: MemoryAdapter) => ({
  store, deviceId: () => 'laptop', clock: { now: () => (clock += 1000) },
  timers: { set: () => 0, clear: () => {} }, remoteChanged: () => {}, failureCause: () => 'other', report: () => {},
  clearOffFileData: () => {}, clearedErase: () => null, noteCleared: () => {}, tier: 'cloud',
  mirror: { adapter: new MemoryAdapter(), pending: { get: () => false, set: () => {}, clear: () => {} }, writesStopped: () => false, wipe: async () => {}, opened: () => {} },
}) as RecordHost;
const turn = (s: ChatSession, n: number, assistantMessageId: string | null) =>
  s.recordExchange({ conversationId: 'A', isNew: n === 1, userText: `SYNTHETIC_Q${n}`, assistantText: `SYNTHETIC_A${n}`, assistantMessageId });

describe('US-15 AC89: old and new reply ids', () => {
  it('an older file (u-/a- ids only) migrates with its ids and order unchanged', () => {
    const t = '2026-11-01T00:00:00.000Z';
    const raw = {
      schemaVersion: 1, meta: { deviceId: 'old', updatedAt: t },
      conversations: [{ id: 'A', title: 'SYNTHETIC', createdAt: t, updatedAt: t, messages: [
        { id: 'u-1', role: 'user', content: 'q', createdAt: t }, { id: 'a-1', role: 'assistant', content: 'a', createdAt: t },
      ] }],
    };
    const file = migrateChatHistoryFile(raw, { deviceId: 'laptop', now: t });
    expect(file.conversations[0].messages.map((m) => m.id)).toEqual(['u-1', 'a-1']);
  });

  it('a conversation written by an older page (a- ids) and a newer one (assistant- ids) merges both ways and reads in order', async () => {
    const cloud = new MemoryCloud();
    const older = await ChatSession.open(host(new MemoryAdapter(cloud)));
    await turn(older, 1, null); // an older page: the session mints a-<time>
    const newer = await ChatSession.open(host(new MemoryAdapter(cloud)));
    expect(await turn(newer, 2, 'assistant-n2')).toEqual([{ id: 'assistant-n2', state: 'saved' }]);
    await turn(older, 3, null); // the older page's copy lacks turn 2: the merge keeps both
    const read = await ChatSession.open(host(new MemoryAdapter(cloud)));
    const messages = read.getMessages('A');
    expect(messages.map((m) => m.content)).toEqual(['SYNTHETIC_Q1', 'SYNTHETIC_A1', 'SYNTHETIC_Q2', 'SYNTHETIC_A2', 'SYNTHETIC_Q3', 'SYNTHETIC_A3']);
    const ids = messages.filter((m) => m.role === 'assistant').map((m) => m.id);
    expect(ids[0]).toMatch(/^a-\d+$/);
    expect(ids[1]).toBe('assistant-n2');
    expect(ids[2]).toMatch(/^a-\d+$/);
    expect(read.listConversations().map((c) => c.title)).toEqual(['SYNTHETIC_Q1']);

    // Shown as read, and a mark finds only the reply it names.
    const s0 = { ...initialChatState({ erase: 'E0', moving: 'none' }), shown: { key: 'thread:A' as const, id: 'A', opening: 1 }, load: { phase: 'loading' as const, opening: 1, id: 'A' } };
    const shown = transition(s0, { type: 'load-landed', opening: 1, id: 'A', turns: messages }).state;
    expect(shown.messages).toEqual(messages);
    const marked = withSaves(shown.messages, { 'assistant-n2': 'held' });
    expect(marked.filter((m) => m.historySave).map((m) => m.id)).toEqual(['assistant-n2']);
  });
});
