// US-04 AC8. Generate from the original inputs alone. The committed table
// remains the independent expectation for every client replaying these cases.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { transition, type MoveTestEvent, type MoveTestState } from './move-test-flow';

const days = { from: '2024-03-12', to: '2024-02-21' };
const panel = { opened: 2, ...days, answers: { h1: 'held' } } as const;
const unasked = { phase: 'unasked' } as const;
const closed = { phase: 'closed', opened: 2 } as const;
const open = { phase: 'open', ...panel, failure: null } as const;
const failed = { ...open, failure: { status: 'error' } } as const;
const saving = { phase: 'saving', ...panel } as const;
const pick = { type: 'pick', ...days } as const;
const another = { ...pick, to: '2024-02-20' };
const answer = { type: 'answer', heldId: 'h1', keep: 'moving' } as const;
const press = { type: 'press' } as const;
const close = { type: 'close' } as const;
const landed = (opened: number, status: 'ok' | 'changed' | 'error'): MoveTestEvent => ({ type: 'landed', opened, outcome: { status } });
const invalid: MoveTestEvent = { type: 'landed', opened: 2, outcome: { status: 'invalid',
  refusal: { ok: false, reason: 'future-date', message: 'x' } } };

const inputs: [string, MoveTestState, MoveTestEvent][] = [
  ['first pick opens the panel', unasked, pick],
  ['answer: no panel', unasked, answer],
  ['press: no panel', unasked, press],
  ['landed ok: nothing to close', unasked, landed(0, 'ok')],
  ['close: no panel', unasked, close],
  ['pick opens a fresh panel', closed, pick],
  ['answer: no panel', closed, answer],
  ['press: no panel', closed, press],
  ['landed ok stays closed', closed, landed(2, 'ok')],
  ['landed error lands nowhere', closed, landed(2, 'error')],
  ['close', closed, close],
  ['same pick keeps answers', open, pick],
  ['another pick starts again', open, another],
  ['another pick drops the failure', failed, another],
  ['answer', open, answer],
  ['press starts the write, failure cleared', failed, press],
  ['a stray landing changes nothing', open, landed(2, 'error')],
  ['landed ok closes even a newer panel', open, landed(1, 'ok')],
  ['landed changed closes', open, landed(1, 'changed')],
  ['close (Cancel, or a typed hold at the press)', open, close],
  ['same pick keeps the write running', saving, pick],
  ['another pick opens a fresh panel', saving, another],
  ['answer still changes', saving, answer],
  ['press while saving does nothing', saving, press],
  ['landed ok closes', saving, landed(2, 'ok')],
  ['landed changed closes', saving, landed(2, 'changed')],
  ['landed error reopens with the failure', saving, landed(2, 'error')],
  ['landed invalid reopens with the refusal', saving, invalid],
  ['a failure from an earlier panel lands nowhere', saving, landed(1, 'error')],
  ['Cancel waits', saving, close],
];

it('regenerates the move table byte for byte', () => {
  const cases = inputs.map(([name, state, event]) => ({ name, state, event, next: transition(state, event) }));
  const reference = 'packages/health-core/src/move-test-flow.ts transition';
  const path = join(__dirname, '__fixtures__/move-test-flow-cases.json');
  const generated = JSON.stringify({ reference, cases }, null, 2) + '\n';
  if (process.env.WRITE_MOVE_TEST_FLOW === '1') writeFileSync(path, generated);
  expect(readFileSync(path, 'utf8')).toBe(generated);
});
