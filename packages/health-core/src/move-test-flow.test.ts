/**
 * US-04 AC8: the move's transition table. Each row is a state, an event and the
 * state that follows; every phase meets every event. The page's own pins
 * (MoveTestPanel.test.tsx, "every event order") check what the person sees.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MOVE_UNASKED, transition, type MoveLanding, type MoveTestEvent, type MoveTestState } from './move-test-flow';

interface Case { name: string; state: MoveTestState; event: MoveTestEvent; next: MoveTestState }
const { cases } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/move-test-flow-cases.json'), 'utf8')) as { cases: Case[] };

describe('US-04 AC8: the move, one state', () => {
  it.each(cases.map(c => [`${c.state.phase} + ${c.event.type}: ${c.name}`, c] as const))('%s', (_, c) => {
    expect(transition(c.state, c.event)).toEqual(c.next);
  });

  // The sub-cases the phase-by-event grid can hide, each written by hand from how the page behaved before.
  const open = (opened: number): MoveTestState =>
    ({ phase: 'open', opened, from: '2024-03-12', to: '2024-02-20', answers: { h1: 'held' }, failure: null });
  const saving = (opened: number): MoveTestState =>
    ({ phase: 'saving', opened, from: '2024-03-12', to: '2024-02-21', answers: { h1: 'moving' } });
  const refusal: MoveLanding = { status: 'invalid', refusal: { ok: false, reason: 'same-day', message: 'x' } };
  const subCases: [string, MoveTestState, MoveTestEvent, MoveTestState][] = [
    // An earlier panel's write landing on a newer open panel: ok and changed close it (as before), a failure leaves it.
    ['older ok closes the newer open panel', open(2), { type: 'landed', opened: 1, outcome: { status: 'ok' } }, { phase: 'closed', opened: 2 }],
    ['older changed closes the newer open panel', open(2), { type: 'landed', opened: 1, outcome: { status: 'changed' } }, { phase: 'closed', opened: 2 }],
    ['older error leaves the newer open panel', open(2), { type: 'landed', opened: 1, outcome: { status: 'error' } }, open(2)],
    ['older invalid leaves the newer open panel', open(2), { type: 'landed', opened: 1, outcome: refusal }, open(2)],
    // The same, on a newer panel that is itself saving.
    ['older ok closes the newer saving panel', saving(2), { type: 'landed', opened: 1, outcome: { status: 'ok' } }, { phase: 'closed', opened: 2 }],
    ['older changed closes the newer saving panel', saving(2), { type: 'landed', opened: 1, outcome: { status: 'changed' } }, { phase: 'closed', opened: 2 }],
    ['older error leaves the newer saving panel saving', saving(2), { type: 'landed', opened: 1, outcome: { status: 'error' } }, saving(2)],
    ['older invalid leaves the newer saving panel saving', saving(2), { type: 'landed', opened: 1, outcome: refusal }, saving(2)],
    ['close while saving waits', saving(1), { type: 'close' }, saving(1)],
    ['a second press while saving does nothing', saving(1), { type: 'press' }, saving(1)],
  ];
  it.each(subCases)('%s', (_, state, event, next) => {
    expect(transition(state, event)).toEqual(next);
  });

  it('covers every phase with every event', () => {
    const met = new Set(cases.map(c => `${c.state.phase}/${c.event.type}`));
    for (const phase of ['unasked', 'closed', 'open', 'saving']) {
      for (const type of ['pick', 'answer', 'press', 'landed', 'close']) expect(met, `${phase}/${type}`).toContain(`${phase}/${type}`);
    }
  });

  it('a landing on a closed panel gives back the same state, since a new one would take the focus again', () => {
    const closed: MoveTestState = { phase: 'closed', opened: 2 };
    for (const status of ['ok', 'changed', 'error'] as const) expect(transition(closed, { type: 'landed', opened: 0, outcome: { status } })).toBe(closed);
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
