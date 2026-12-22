import type { Seen } from './body-measures';
import type { Field } from './boxes';

export interface WidgetSave {
  // A save may replace only what the person has seen of the record.
  seen: Seen;
  // Each save's number is its place in request order.
  asked: number;
  // Per field, the request number after which this page wrote it.
  ownAfter: Partial<Record<Field, number>>;
  // A conflict after a request means that save may no longer write the field.
  conflictAfter: Partial<Record<Field, number>>;
  // Valid entries a save could not keep go with the next save.
  unsaved: ReadonlySet<Field>;
  // A waist was kept this page view. waist_widget_saved may go once a ratio exists.
  waistKept: boolean;
}

export type WidgetSaveEvent =
  | { type: 'asked' }
  // `seen` is what still counts as seen after a failed save of the person's own entries.
  | { type: 'failed'; chosen: ReadonlySet<Field>; seen: Seen }
  // `settled` excludes refusals. `changed` means changed elsewhere.
  // `seen` is the record read anew for the settled fields.
  | { type: 'stored'; settled: ReadonlySet<Field>; saved: readonly Field[]; changed: readonly Field[]; seen: Seen };

export const start = (seen: Seen): WidgetSave => ({ seen, asked: 0, ownAfter: {}, conflictAfter: {}, unsaved: new Set(), waistKept: false });

// `own` marks fields this page wrote after the request. The save expects this page's own row.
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
      return { ...state, seen: event.seen, unsaved: new Set([...state.unsaved, ...event.chosen]) };
    case 'stored': {
      // After every save asked for so far, before any asked for next.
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
