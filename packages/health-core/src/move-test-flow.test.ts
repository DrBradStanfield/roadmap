/**
 * US-04 AC8: the move's transition table. Each row is a state, an event and the
 * state that follows; every phase meets every event. The page's own pins
 * (MoveTestPanel.test.tsx, "every event order") check what the person sees.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MOVE_UNASKED, transition, type MoveTestEvent, type MoveTestState } from './move-test-flow';

interface Case { name: string; state: MoveTestState; event: MoveTestEvent; next: MoveTestState }
const { cases } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/move-test-flow-cases.json'), 'utf8')) as { cases: Case[] };

describe('US-04 AC8: the move, one state', () => {
  it.each(cases.map(c => [`${c.state.phase} + ${c.event.type}: ${c.name}`, c] as const))('%s', (_, c) => {
    expect(transition(c.state, c.event)).toEqual(c.next);
  });

  it('covers every phase with every event', () => {
    const met = new Set(cases.map(c => `${c.state.phase}/${c.event.type}`));
    for (const phase of ['unasked', 'closed', 'open', 'saving']) {
      for (const type of ['pick', 'answer', 'press', 'landed', 'close']) expect(met, `${phase}/${type}`).toContain(`${phase}/${type}`);
    }
  });

  it('starts unasked, and never changes the state it is given', () => {
    expect(MOVE_UNASKED).toEqual({ phase: 'unasked' });
    for (const c of cases) {
      const before = JSON.stringify(c.state);
      transition(c.state, c.event);
      expect(JSON.stringify(c.state)).toBe(before);
    }
  });
});
