import { expect, it } from 'vitest';
import { transition } from './useRangeWait';

const settled = { kind: 'settled' } as const;
const typing = { kind: 'typing', key: 'cell', text: 'a' } as const;
const next = { ...typing, text: 'b' };
const expiry = { kind: 'expired', held: typing } as const;

it.each([settled, typing, next])('US-03 AC7 settles only the current pause from %o', state => {
  expect(transition(state, settled)).toEqual(settled);
  expect(transition(state, next)).toEqual(next);
  expect(transition(state, expiry)).toEqual(state === typing ? settled : state);
});
