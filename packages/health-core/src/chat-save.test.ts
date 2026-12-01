/**
 * US-15 AC86: the reply save transition, every event from every state. A
 * reply is absent (never held, or terminal: saved or lost) or held.
 */
import { describe, expect, it } from 'vitest';
import { transition, type HeldReplies, type SaveEvent } from './chat-save';
import type { ChatFileConversation, ChatHistoryFile } from './chat-history';

const T = '2026-12-02T10:00:00.000Z';
const conv = (id: string, messageIds: string[], deleted = false): ChatFileConversation => ({
  id, title: deleted ? '' : 't', createdAt: T, updatedAt: T, ...(deleted ? { deleted: true } : {}),
  messages: messageIds.map((m) => ({ id: m, role: 'assistant' as const, content: 'c', createdAt: T })),
});
const file = (...conversations: ChatFileConversation[]): ChatHistoryFile =>
  ({ schemaVersion: 1, meta: { createdAt: T, updatedAt: T, lastDeviceId: 'd', lamport: 1 }, conversations }) as ChatHistoryFile;

const NONE: HeldReplies = new Map();
const HELD: HeldReplies = new Map([['r1', { state: 'held', conversationId: 'A' }]]);
const held = (h: HeldReplies) => Object.fromEntries([...h].map(([id, r]) => [id, r.conversationId]));

const EVENTS: Array<[string, SaveEvent]> = [
  ['appended r1', { type: 'appended', id: 'r1', conversationId: 'A' }],
  ['written, A live holding r1', { type: 'written', file: file(conv('A', ['r1'])) }],
  ['written, A deleted', { type: 'written', file: file(conv('A', [], true)) }],
  ['written, A absent (taken before r1 was added)', { type: 'written', file: file(conv('B', ['x'])) }],
  ['written, A live without r1 (taken before r1 was added)', { type: 'written', file: file(conv('A', ['r0'])) }],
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
    ['saved', { type: 'written', file: file(conv('A', ['r1'])) } as SaveEvent],
    ['lost by a deleted conversation', { type: 'written', file: file(conv('A', [], true)) } as SaveEvent],
    ['lost by a swap', { type: 'copy-replaced' } as SaveEvent],
    ['lost by a refusal', { type: 'refused', id: 'r1' } as SaveEvent],
  ])('a reply %s stays terminal: no later write, failure or swap says it again', (_name, settle) => {
    const after = transition(HELD, settle).held;
    for (const [name, e] of EVENTS) {
      if (name.startsWith('appended') || name.startsWith('refused')) continue; // a new reply, or the session's own refusal
      expect(transition(after, e)).toEqual({ held: NONE, changes: [] });
    }
  });

  it('settles each held reply by its own conversation in one write', () => {
    const two: HeldReplies = new Map([
      ['a1', { state: 'held', conversationId: 'A' }],
      ['b1', { state: 'held', conversationId: 'B' }],
      ['c1', { state: 'held', conversationId: 'C' }],
    ]);
    const { held: left, changes } = transition(two, { type: 'written', file: file(conv('A', [], true), conv('B', ['b0', 'b1'])) });
    expect(changes).toEqual([{ id: 'a1', state: 'lost' }, { id: 'b1', state: 'saved' }]);
    expect(held(left)).toEqual({ c1: 'C' });
  });
});
