// The waist-to-height widget's save queue (US-74 AC4): what each save may
// replace, what it does to the boxes after, and what it counts. Saves run one
// after another. Each is bound to what the person saw when it was asked for
// (review R2): a later save of the person's own does not make it a conflict,
// and a conflict found by an earlier one drops the field from any save asked
// before it, until the person types again. A valid entry that did not save
// goes with the next save (review R8). Nothing is said on the page about any of it (Brad 2026-11-18);
// a save resolves true only once every pending entry is kept, which the next-step link waits for.
import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { UnitSystem } from '@roadmap/health-core/units';
import { trackProductEvent } from '../lib/server-api';
import { recordDays, recordMeasured, resultsFor, saveMeasured, seenAfterFailure, seenNow, seenWith, type Seen } from './body-measures';
import { INPUT_OF, readBoxes, settle, type Boxes, type Field } from './boxes';
import { useTreeErase } from './FollowErase';
import { start, transition, writable, type WidgetSave, type WidgetSaveEvent } from './widget-save-state';

type Days = ReturnType<typeof recordDays>;

/** One page view, however many waist blocks it holds (Codex review 1871b R7): the blocks mounted now,
 *  and whether this view has counted its waist_widget_saved. The first block to mount starts a view. */
export const pageView = { mounted: 0, savedCounted: false };

export function useWidgetSave(args: {
  now: MutableRefObject<{ boxes: Boxes; system: UnitSystem }>;
  setBoxes: Dispatch<SetStateAction<Boxes>>;
  setDays: Dispatch<SetStateAction<Days>>;
}): (fields: readonly Field[], atOnce?: boolean) => Promise<boolean> {
  const { now, setBoxes, setDays } = args;
  // The erase this tree was mounted under: every save it asks, queued or not, writes under it or not at all (US-75 AC8).
  const erase = useTreeErase();
  // The queue's one state (widget-save-state.ts): what was seen, the order of asking, what waits, what was kept.
  const state = useRef<WidgetSave | null>(null);
  state.current ??= start(seenNow());
  const step = useCallback((event: WidgetSaveEvent) => (state.current = transition(state.current!, event)), []);
  // Saves run one after another: the queue's tail, as useLongitudinalSave's savesRef, not a mode.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  // `atOnce`: run now, not behind the queue, so the store holds its writes before the caller returns (a page hide's write).
  const save = (fields: readonly Field[], atOnce = false): Promise<boolean> => {
    const { boxes: snapshot, system: unit } = now.current;
    const { values, entered } = readBoxes(snapshot, unit);
    const asked = new Set([...fields, ...state.current!.unsaved].filter((f) => entered.has(f) && values[INPUT_OF[f]] !== undefined));
    if (asked.size === 0) return queue.current.then(() => state.current!.unsaved.size === 0);
    const { asked: number, seen: baseline } = step({ type: 'asked' });
    const run = async (): Promise<boolean> => {
      // A field a conflict refilled after this was asked is not this save's to write;
      // a field this page wrote after it was asked: its own row is what it expects.
      const { chosen, own } = writable(state.current!, number, asked);
      if (chosen.size === 0) return state.current!.unsaved.size === 0;
      const base: Seen = { ...seenWith(baseline, own), pending: state.current!.seen.pending };
      // A save that throws ends as one the store could not keep.
      const outcome = await saveMeasured(values, chosen, base, unit, erase).catch(() => ({ kind: 'failed' as const, staged: { saved: [], inserted: [] } }));
      if (outcome.kind === 'failed') {
        // The drafts stay for the next save; only the person's own entries count as seen (A3, A4).
        step({ type: 'failed', chosen, seen: seenAfterFailure(state.current!.seen, values, chosen, outcome.staged) });
        return false;
      }
      // At once, a field found changed may be an earlier save's own row, its write unanswered: not marked a conflict, asked again behind it.
      const again = atOnce ? outcome.changed : [];
      const refused = new Set([...outcome.refused, ...again]);
      const settled = new Set([...chosen].filter((f) => !refused.has(f)));
      // Each settled box now holds the record's value, with its day, unless it
      // was typed in since this save began: that box is newer than the save (C6, R5).
      const record = recordMeasured(), days = recordDays();
      setBoxes((prev) => {
        const out = { ...prev };
        for (const f of settled) if (prev[f] === snapshot[f]) out[f] = settle(f, prev[f], record[INPUT_OF[f]], now.current.system);
        return out;
      });
      setDays((prev) => {
        const out = { ...prev };
        for (const f of ['weight', 'waist'] as const) if (settled.has(f)) out[f] = days[f];
        return out;
      });
      const { waistKept } = step({ type: 'stored', settled, saved: outcome.saved, changed: outcome.changed.filter((f) => !again.includes(f)), seen: seenWith(state.current!.seen, settled) });
      // waist_widget_saved goes once per page view, once a waist is kept and a ratio exists (Brad 2026-11-18, review R9).
      if (waistKept && !pageView.savedCounted && resultsFor(record, unit)?.whtr) {
        pageView.savedCounted = true;
        trackProductEvent('waist_widget_saved');
      }
      if (again.length > 0) void save(again);
      // A refused entry is not kept (one typed under an older erase among them): the next step stays (US-74 AC4).
      return refused.size === 0 && state.current!.unsaved.size === 0;
    };
    const next = atOnce ? run() : queue.current.then(run);
    queue.current = (atOnce ? Promise.all([queue.current, next]) : next).catch(() => undefined);
    return next.catch(() => false);
  };
  return save;
}

