/** US-13 AC27: which printed numbers are one blood pressure. `Sv` is a top in the list `v`, `D?` an unreadable bottom, `L` another test, a digit its column. */
import { describe, expect, it } from 'vitest';
import { pressureMates } from './pressure-readings';

describe('pressureMates', () => {
  const mates = (text: string) => pressureMates(text.split(' ').map((t) => ({ metric: t[0] === 'S' ? 'systolic_bp' : t[0] === 'D' ? 'diastolic_bp' : 'ldl', column: t[2] ?? '', list: t[1] === '?' ? null : t[1]! })));
  it.each<[string, Array<number | string>]>([
    ['Sv Dv', [1, 0]], ['Dv Sv', [1, 0]], ['Sv Da', [1, 0]], ['Sv', ['alone']], ['Sv Sv', ['alone', 'alone']],
    ['Sv Dv Sv Dv', [1, 0, 3, 2]], ['Sv Dv Dv', [1, 0, 'unknown']], ['Sv Dv Dv Sv', [1, 0, 'unknown', 'unknown']],
    ['Sv Sv Dv Dv', ['unknown', 'unknown', 'unknown', 'unknown']], ['Sv Dv Sa', [1, 0, 'unknown']],
    ['Sv Dv Da Sa', ['unknown', 'unknown', 'unknown', 'unknown']], ['Dv Sa Da Sa', ['unknown', 'unknown', 'unknown', 'unknown']],
    ['Dv Dv Sv Sv Da Sa', ['unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown']], ['Sv Dv Sv Sa Da', [1, 0, 'unknown', 4, 3]], ['Sv Sa Da', ['unknown', 2, 1]],
    ['Sv Dv S?', ['unknown', 'unknown', 'unknown']], ['Sv1 Dv2', ['alone', 'alone']], ['Sv Lv Dv', [2, 'unknown', 0]],
  ])('%s', (text, expected) => expect(mates(text)).toEqual(expected));
});
