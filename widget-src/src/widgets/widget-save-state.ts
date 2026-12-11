// The waist-to-height widget's save state (US-74 AC4), stepped by useWidgetSave.ts.
// The widget draws nothing about saving (Brad 2026-11-18), so there is no phase:
// the state is what the queue knows between saves, changed only by the pure
// `transition`. The hook reads the record (seenWith, seenAfterFailure) and
// passes what it read in on the event.
import type { Seen } from './body-measures';
import type { Field } from './boxes';

export interface WidgetSave {
  /** What the person has seen of the record: all a save may replace (review A4, R5). */
  seen: Seen;
  /** How many saves were asked for: each save's number is its place in that order (review R2). */
  asked: number;
  /** Per field, the number after which this page's own write came (review R2). */
  ownAfter: Partial<Record<Field, number>>;
  /** Per field, the number after which a conflict came: the field is no longer any earlier save's to write. */
  conflictAfter: Partial<Record<Field, number>>;
  /** Valid entries a save could not keep: they go with the next save (review R8). */
  unsaved: ReadonlySet<Field>;
  /** A waist was kept this page view: waist_widget_saved may go once a ratio exists (review R9). */
  waistKept: boolean;
}

export type WidgetSaveEvent =
  /** A save was asked for: it takes the next number. */
  | { type: 'asked' }
  /** The store could not keep `chosen`; `seen` is what the person's own entries leave seen (A3, A4). */
  | { type: 'failed'; chosen: ReadonlySet<Field>; seen: Seen }
  /** The store answered: `settled` are the chosen entries it did not refuse; `saved` it wrote, `changed` it found
   *  changed elsewhere. `seen` is the record read anew for the settled fields. */
  | { type: 'stored'; settled: ReadonlySet<Field>; saved: readonly Field[]; changed: readonly Field[]; seen: Seen };

export const start = (seen: Seen): WidgetSave => ({ seen, asked: 0, ownAfter: {}, conflictAfter: {}, unsaved: new Set(), waistKept: false });

/** The fields save `number` may write, of those it `chose`, as it runs: a field a conflict refilled after it was
 *  asked is not its to write; `own` are those this page wrote after it was asked, whose own row it expects. */
export function writable(state: WidgetSave, number: number, chose: ReadonlySet<Field>): { chosen: Set<Field>; own: Set<Field> } {
  const chosen = new Set([...chose].filter((f) => (state.conflictAfter[f] ?? 0) <= number));
  return { chosen, own: new Set([...chosen].filter((f) => (state.ownAfter[f] ?? 0) > number)) };
}

const stamp = (marks: Partial<Record<Field, number>>, fields: readonly Field[], after: number) =>
  fields.length === 0 ? marks : { ...marks, ...Object.fromEntries(fields.map((f) => [f, after])) };

export function transition(state: WidgetSave, event: WidgetSaveEvent): WidgetSave {
  switch (event.type) {
    case 'asked':
      return { ...state, asked: state.asked + 1 };
    case 'failed':
      // The drafts stay for the next save.
      return { ...state, seen: event.seen, unsaved: new Set([...state.unsaved, ...event.chosen]) };
    case 'stored': {
      // After every save asked so far, before any asked next.
      const after = state.asked + 0.5;
      return {
        ...state,
        seen: { ...event.seen, pending: undefined },
        unsaved: new Set([...state.unsaved].filter((f) => !event.settled.has(f))),
        ownAfter: stamp(state.ownAfter, event.saved, after),
        conflictAfter: stamp(state.conflictAfter, event.changed, after),
        waistKept: state.waistKept || event.saved.includes('waist'),
      };
    }
  }
}
