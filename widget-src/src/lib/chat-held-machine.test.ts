/**
 * US-11 AC16: what chat history this device holds, as Settings know it, is one
 * named state; Delete all my data is offered unless the read answered none.
 */
import { describe, expect, it } from 'vitest';
import { CHAT_HELD_START, offersDelete, transition, type ChatHeld, type ChatHeldEvent } from './chat-held-machine';

const a = Symbol('read a');
const b = Symbol('read b');
const unknown = (read: symbol): ChatHeld => ({ phase: 'unknown', read });

describe('US-11 AC16: chat-held transition', () => {
  const rows: [string, ChatHeld, ChatHeldEvent, ChatHeld][] = [
    ['a read begins from idle', CHAT_HELD_START, { type: 'read-began', read: a }, unknown(a)],
    ['a read begins again after an answer', { phase: 'absent' }, { type: 'read-began', read: b }, unknown(b)],
    ['a read begins again while another runs', unknown(a), { type: 'read-began', read: b }, unknown(b)],
    ['a read begins again after a conversation was found', { phase: 'present' }, { type: 'read-began', read: b }, unknown(b)],
    ['a read begins again after a failed read', { phase: 'unavailable' }, { type: 'read-began', read: b }, unknown(b)],
    ['the read answers with a conversation', unknown(a), { type: 'read-answered', read: a, conversations: 2 }, { phase: 'present' }],
    ['the read answers with none', unknown(a), { type: 'read-answered', read: a, conversations: 0 }, { phase: 'absent' }],
    ['the read fails', unknown(a), { type: 'read-answered', read: a, conversations: null }, { phase: 'unavailable' }],
    ['an earlier read answers late', unknown(b), { type: 'read-answered', read: a, conversations: 0 }, unknown(b)],
    ['an answer after the read ended', CHAT_HELD_START, { type: 'read-answered', read: a, conversations: 1 }, CHAT_HELD_START],
    ['an answer after another answer', { phase: 'present' }, { type: 'read-answered', read: a, conversations: 0 }, { phase: 'present' }],
    ['the read ends while it runs', unknown(a), { type: 'read-ended' }, CHAT_HELD_START],
    ['the read ends after it answered', { phase: 'present' }, { type: 'read-ended' }, CHAT_HELD_START],
    ['the read ends while idle', CHAT_HELD_START, { type: 'read-ended' }, CHAT_HELD_START],
  ];
  it.each(rows)('%s', (_name, state, event, next) => {
    expect(transition(state, event)).toEqual(next);
  });

  it('a new read refuses the earlier read\'s answer, then takes its own', () => {
    const begun = transition(unknown(a), { type: 'read-began', read: b });
    const late = transition(begun, { type: 'read-answered', read: a, conversations: 0 });
    expect(late).toEqual(unknown(b));
    expect(transition(late, { type: 'read-answered', read: b, conversations: 1 })).toEqual({ phase: 'present' });
  });

  it('an event that changes nothing returns the same state', () => {
    const s = unknown(b);
    expect(transition(s, { type: 'read-answered', read: a, conversations: 0 })).toBe(s);
    expect(transition(CHAT_HELD_START, { type: 'read-ended' })).toBe(CHAT_HELD_START);
  });
});

describe('US-11 AC16: Delete all my data is offered for the chat alone', () => {
  it.each([
    [unknown(a), true],
    [{ phase: 'unavailable' } as ChatHeld, true],
    [{ phase: 'present' } as ChatHeld, true],
    [{ phase: 'absent' } as ChatHeld, false],
    [CHAT_HELD_START, false],
  ])('%o offers it: %s', (state, offered) => {
    expect(offersDelete(state)).toBe(offered);
  });
});
