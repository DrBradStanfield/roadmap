/**
 * US-15 AC86: the reply save transition, every event from every state. A
 * reply is absent (never held, or settled: saved or lost) or held.
 */
import { describe, expect, it } from 'vitest';
import { transition, writtenOf, type HeldReplies, type SaveEvent } from './chat-save';
import type { ChatFileConversation, ChatHistoryFile } from './chat-history';

const T = '2026-12-02T10:00:00.000Z';
const conv = (id: string, messageIds: string[], deleted = false): ChatFileConversation => ({
  id, title: deleted ? '' : 't', createdAt: T, updatedAt: T, ...(deleted ? { deleted: true } : {}),
  messages: messageIds.map((m) => ({ id: m, role: 'assistant' as const, content: 'c', createdAt: T })),
});
const file = (...conversations: ChatFileConversation[]): ChatHistoryFile =>
  ({ schemaVersion: 1, meta: { createdAt: T, updatedAt: T, lastDeviceId: 'd', lamport: 1 }, conversations }) as ChatHistoryFile;

const NONE: HeldReplies = new Map();
const HELD: HeldReplies = new Map([['r1', { conversationId: 'A' }]]);
const held = (h: HeldReplies) => Object.fromEntries([...h].map(([id, r]) => [id, r.conversationId]));

const EVENTS: Array<[string, SaveEvent]> = [
  ['appended r1', { type: 'appended', id: 'r1', conversationId: 'A' }],
  ['written, A live holding r1', { type: 'written', file: writtenOf(file(conv('A', ['r1']))) }],
  ['written, A deleted', { type: 'written', file: writtenOf(file(conv('A', [], true))) }],
  ['written, A absent (taken before r1 was added)', { type: 'written', file: writtenOf(file(conv('B', ['x']))) }],
  ['written, A live without r1 (taken before r1 was added)', { type: 'written', file: writtenOf(file(conv('A', ['r0']))) }],
  ['write-failed', { type: 'write-failed' }],
  ['copy-replaced', { type: 'copy-replaced' }],
  ['refused r1', { type: 'refused', id: 'r1' }],
];

// [event, from absent: held after, changes], [from held: held after, changes]
const TABLE: Record<string, [[Record<string, string>, unknown[]], [Record<string, string>, unknown[]]]> = {
  'appended r1': [[{ r1: 'A' }, []], [{ r1: 'A' }, []]],
  'written, A live holding r1': [[{}, []], [{}, [{ id: 'r1', state: 'saved' }]]],
  'written, A deleted': [[{}, []], [{}, [{ id: 'r1', state: 'lost' }]]],
  'written, A absent (taken before r1 was added)': [[{}, []], [{ r1: 'A' }, []]],
  'written, A live without r1 (taken before r1 was added)': [[{}, []], [{ r1: 'A' }, []]],
  'write-failed': [[{}, []], [{ r1: 'A' }, [{ id: 'r1', state: 'held' }]]],
  'copy-replaced': [[{}, []], [{}, [{ id: 'r1', state: 'lost' }]]],
  'refused r1': [[{}, [{ id: 'r1', state: 'lost' }]], [{}, [{ id: 'r1', state: 'lost' }]]],
};

describe('US-15 AC86: reply save transition table', () => {
  it.each(EVENTS)('%s, from absent and from held', (name, e) => {
    const [fromNone, fromHeld] = TABLE[name];
    const a = transition(NONE, e);
    expect([held(a.held), a.changes]).toEqual(fromNone);
    const b = transition(HELD, e);
    expect([held(b.held), b.changes]).toEqual(fromHeld);
  });

  it('covers every event type', () => {
    expect(new Set(EVENTS.map(([, e]) => e.type))).toEqual(new Set(['appended', 'written', 'write-failed', 'copy-replaced', 'refused']));
  });

  it('never mutates the map it is given', () => {
    for (const [, e] of EVENTS) transition(HELD, e);
    expect(held(HELD)).toEqual({ r1: 'A' });
  });

  it.each([
    ['saved', { type: 'written', file: writtenOf(file(conv('A', ['r1']))) } as SaveEvent],
    ['lost by a deleted conversation', { type: 'written', file: writtenOf(file(conv('A', [], true))) } as SaveEvent],
    ['lost by a swap', { type: 'copy-replaced' } as SaveEvent],
    ['lost by a refusal', { type: 'refused', id: 'r1' } as SaveEvent],
  ])('a reply %s is terminal: every later event acts as for a reply never held', (_name, settle) => {
    const after = transition(HELD, settle).held;
    expect(after).toEqual(NONE);
    // No write, failure or swap says it again. An append or a refusal of the
    // same id would be a new reply's, and ids are never reused (chat-save.ts).
    for (const [name, e] of EVENTS) {
      const { held: h, changes } = transition(after, e);
      expect([held(h), changes]).toEqual(TABLE[name][0]);
    }
  });

  it('settles by what was written: a later change to the merged file does not reach the snapshot', () => {
    const merged = file(conv('A', ['r1']));
    const sent = writtenOf(merged);
    merged.conversations[0].messages.push({ id: 'r2', role: 'assistant', content: 'c', createdAt: T });
    merged.conversations[0].deleted = true;
    const two: HeldReplies = new Map([['r1', { conversationId: 'A' }], ['r2', { conversationId: 'A' }]]);
    const { held: left, changes } = transition(two, { type: 'written', file: sent });
    expect(changes).toEqual([{ id: 'r1', state: 'saved' }]);
    expect(held(left)).toEqual({ r2: 'A' });
  });

  it('settles each held reply by its own conversation in one write', () => {
    const two: HeldReplies = new Map([
      ['a1', { conversationId: 'A' }],
      ['b1', { conversationId: 'B' }],
      ['c1', { conversationId: 'C' }],
    ]);
    const { held: left, changes } = transition(two, { type: 'written', file: writtenOf(file(conv('A', [], true), conv('B', ['b0', 'b1']))) });
    expect(changes).toEqual([{ id: 'a1', state: 'lost' }, { id: 'b1', state: 'saved' }]);
    expect(held(left)).toEqual({ c1: 'C' });
  });
});
