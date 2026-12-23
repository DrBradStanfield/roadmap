import { describe, expect, it } from 'vitest';
import { transition } from './cloud-inbox';
import { now, record, live, type Phase, type Kind, off, result, actions, step, book, restore, idle, checking, sending, waiting, stopped, states } from './cloud-inbox.test-helpers';

describe('US-82 AC1 to AC8', () => {
  const moves: Record<Phase, Partial<Record<Kind, Phase>>> = {
    off: { enable: 'initial', restore: 'idle' },
    initial: { page: 'idle', failed: 'initial' },
    idle: { open: 'listing', press: 'checking' },
    listing: { page: 'idle', failed: 'idle' },
    checking: { refused: 'idle', downloaded: 'claiming', uploading: 'idle', failed: 'idle', unreadable: 'notice' },
    claiming: { refused: 'idle', claimed: 'sending', failed: 'idle' },
    sending: { refused: 'idle', results: 'waiting', failed: 'idle', unreadable: 'notice' },
    notice: { acknowledge: 'idle' },
    waiting: { open: 'listing', show: 'reviewing' },
    reviewing: { close: 'waiting', decline: 'idle', save: 'saving' },
    saving: { verified: 'keeping', missing: 'keeping', failed: 'waiting' },
    keeping: { landed: 'idle', failed: 'waiting' },
    stopped: {}, storageError: {},
  };
  for (const phase of Object.keys(states) as Phase[]) {
    it(phase + ' against every event', () => {
      const state = states[phase];
      expect(state.phase).toBe(phase);
      for (const kind of Object.keys(actions) as Kind[]) {
        const next = step(state, kind);
        const expected = ['off', 'logout', 'erase'].includes(kind) ? 'stopped' :
          kind === 'storeFailed' && 'book' in state ? 'storageError' : moves[phase][kind];
        if (expected) expect(next.phase, kind).toBe(expected);
        else expect(next, kind).toEqual(state);
      }
    });
  }
});

it('US-82 AC1 checks live consent at every step and discards all work', () => {
  expect(step(off, 'enable', { ...live, account: '' })).toEqual(stopped);
  for (const current of [
    { ...live, account: 'two' },
    ...[{ eraseEpoch: 1 }, { erasedAt: now }].map(meta => ({
      ...live, record: { ...record, meta: { ...record.meta, ...meta } },
    })),
  ]) {
    for (const state of Object.values(states).slice(1)) {
      for (const kind of Object.keys(actions) as Kind[]) {
        expect(step(state, kind, current)).toEqual({ phase: 'stopped' });
      }
    }
    expect(transition(off, { ...current, from: off, type: 'restore', stored: book(waiting) })).toEqual(stopped);
  }
  for (const type of ['erase', 'logout', 'off'] as const) {
    const end = transition(waiting, { type });
    expect(end).toEqual({ phase: 'stopped' });
    expect(transition(end, { ...live, from: sending, type: 'results', result })).toEqual(end);
  }
});

it.each(['open', 'press', 'save'] as const)('US-82 AC6 holds %s through the local limit day', type => {
  const day = '2026-12-23';
  const end = transition(sending, { ...live, from: sending, type: 'refused', limitedDay: day });
  expect(book(end)).toEqual({ ...book(checking), limitedDay: day });
  const from = type === 'save' ? step(restore({ ...book(waiting), limitedDay: day }), 'show')
    : restore({ ...book(idle), limitedDay: day });
  expect(transition(from, { ...live, from, type, day }).phase).toBe(type === 'save' ? 'saving' : 'idle');
  expect(transition(from, { ...live, from, type, day: '2026-12-24' }).phase)
    .toBe(type === 'save' ? 'saving' : type === 'press' ? 'checking' : 'listing');
});
