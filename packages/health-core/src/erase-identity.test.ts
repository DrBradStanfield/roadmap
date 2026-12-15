/**
 * US-11 AC6: a clear for an erase removes each entry stored under an earlier
 * one. `eraseLater(record, kept)` is that order, over two
 * erase identities: a higher epoch, or the same epoch with a later erasedAt
 * (none counts as earliest). An unreadable kept identity is earlier than any
 * readable one; an unreadable record identity is never later.
 */
import { describe, expect, it } from 'vitest';
import { eraseLater } from './erase-identity';

const at = (epoch: number, erasedAt: string | null) => JSON.stringify([epoch, erasedAt]);
const T1 = '2026-10-21T10:00:00.000Z';
const T2 = '2026-10-21T10:05:00.000Z';

describe('eraseLater (US-11 AC6)', () => {
  it.each([
    ['a higher epoch', at(3, T1), at(2, T2), true],
    ['a lower epoch', at(1, T2), at(3, T1), false],
    ['the same epoch, a later erasedAt', at(2, T2), at(2, T1), true],
    ['the same epoch, an earlier erasedAt', at(2, T1), at(2, T2), false],
    ['the same erase', at(2, T1), at(2, T1), false],
    ['the same epoch, the record has none', at(0, null), at(0, null), false],
    ['the same epoch, an erasedAt over none', at(1, T1), at(1, null), true],
    ['the same epoch, none over an erasedAt', at(1, null), at(1, T1), false],
    // As the merge orders a tie (merge.ts laterErase): the larger string of one instant is the later.
    ['the same instant spelled with an offset, the larger string', at(1, '2026-10-21T11:00:00.000+01:00'), at(1, T1), true],
    ['the same instant spelled with an offset, the smaller string', at(1, T1), at(1, '2026-10-21T11:00:00.000+01:00'), false],
    ['a kept identity that is not JSON', at(0, null), 'garbage', true],
    ['a kept identity of the wrong shape', at(0, null), '{"epoch":3}', true],
    ['a kept identity with a non-number epoch', at(0, null), '["3",null]', true],
    ['an empty kept identity', at(0, null), '', true],
    ['a record identity that is not JSON', 'garbage', at(0, null), false],
    ['a record identity of the wrong shape', '[3]', at(0, null), false],
  ])('%s', (_case, record, kept, later) => {
    expect(eraseLater(record, kept)).toBe(later);
  });
});
