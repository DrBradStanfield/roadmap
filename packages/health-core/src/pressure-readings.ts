import { OTHER_HALF } from './pressure-halves';

/** `list` is where the model put the number. An unreadable number has null: its place is lost. */
export interface PrintedHalf { metric: string; column: string; list: string | null }
/** The index of the other half, `alone` when its column holds no other half, or `unknown`. */
export type Mate = number | 'alone' | 'unknown';

// A list is read two at a time from its start. At the first two that are not one top and one bottom in the order
// of the first two, the rest is left over. Sliding on to find the next pair would join two readings.
function pairsFromStart(list: readonly number[], isTop: (k: number) => boolean): number[] {
  const topFirst = isTop(list[0]!);
  const broken = list.findIndex((k, place) => isTop(k) !== (place % 2 === 0 ? topFirst : !topFirst));
  const end = broken < 0 ? list.length : broken;
  return list.slice(0, end - (end % 2));
}

/** Which printed blood pressure numbers are one reading. A column is one report's numbers of one day. Rows of other tests are `unknown`. */
export function pressureMates(rows: readonly PrintedHalf[]): Mate[] {
  const mates = rows.map((): Mate => 'unknown');
  const isTop = (k: number) => rows[k]!.metric === 'systolic_bp';
  const halves = [...rows.keys()].filter((k) => OTHER_HALF.has(rows[k]!.metric));
  for (const column of new Set(halves.map((k) => rows[k]!.column))) {
    const own = halves.filter((k) => rows[k]!.column === column);
    const tops = own.filter(isTop).length;
    if (own.some((k) => rows[k]!.list === null)) continue;
    if (tops === 0 || tops === own.length) { for (const k of own) mates[k] = 'alone'; continue; }
    const lists = own.length === 2 ? [own] : [...new Set(own.map((k) => rows[k]!.list))].map((list) => own.filter((k) => rows[k]!.list === list));
    const pairs = lists.map((list) => pairsFromStart(list, isTop));
    const spareTops = lists.map((list) => 2 * list.filter(isTop).length - list.length);
    // Signs that the model split a reading over its two lists.
    const turned = new Set(pairs.filter((list) => list.length).map((list) => isTop(list[0]!))).size > 1;
    if (turned || (spareTops.some((n) => n > 0) && spareTops.some((n) => n < 0))) continue;
    // Two tops or two bottoms first: the model's order cannot be trusted in this column, so the other list's pair is not
    // known either. A number by itself in its list shows no order, and stops nothing.
    if (lists.some((list, i) => list.length > 1 && !pairs[i]!.length)) continue;
    for (const list of pairs) list.forEach((k, place) => { mates[k] = list[place % 2 === 0 ? place + 1 : place - 1]!; });
  }
  return mates;
}
