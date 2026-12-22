// Each save is bound to what the person saw when it was requested.
// The next step waits until every pending entry is kept.
import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { UnitSystem } from '@roadmap/health-core/units';
import { trackProductEvent } from '../lib/server-api';
import { recordDays, recordMeasured, resultsFor, saveMeasured, seenAfterFailure, seenNow, seenWith, type Seen } from './body-measures';
import { INPUT_OF, readBoxes, settle, type Boxes, type Field } from './boxes';
import { useTreeErase } from './FollowErase';
import { start, transition, writable, type WidgetSave, type WidgetSaveEvent } from './widget-save-state';

type Days = ReturnType<typeof recordDays>;

// The first waist block to mount starts a view. Count waist_widget_saved once across all blocks.
export const pageView = { mounted: 0, savedCounted: false };

export function useWidgetSave(args: {
  now: MutableRefObject<{ boxes: Boxes; system: UnitSystem }>;
  setBoxes: Dispatch<SetStateAction<Boxes>>;
  setDays: Dispatch<SetStateAction<Days>>;
}): (fields: readonly Field[], atOnce?: boolean) => Promise<boolean> {
  const { now, setBoxes, setDays } = args;
  // Every save, queued or not, must use the erase captured at mount or write nothing.
  const erase = useTreeErase();
  const state = useRef<WidgetSave | null>(null);
  state.current ??= start(seenNow());
  const step = useCallback((event: WidgetSaveEvent) => (state.current = transition(state.current!, event)), []);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  // On page hide, `atOnce` must reach the store before the caller returns.
  const save = (fields: readonly Field[], atOnce = false): Promise<boolean> => {
    const { boxes: snapshot, system: unit } = now.current;
    const { values, entered } = readBoxes(snapshot, unit);
    const asked = new Set([...fields, ...state.current!.unsaved].filter((f) => entered.has(f) && values[INPUT_OF[f]] !== undefined));
    if (asked.size === 0) return queue.current.then(() => state.current!.unsaved.size === 0);
    const { asked: number, seen: baseline } = step({ type: 'asked' });
    const run = async (): Promise<boolean> => {
      // Skip fields refilled by a conflict until the person types again.
      // A row this page wrote after the request is expected, not a conflict.
      const { chosen, own } = writable(state.current!, number, asked);
      if (chosen.size === 0) return state.current!.unsaved.size === 0;
      const base: Seen = { ...seenWith(baseline, own), pending: state.current!.seen.pending };
      const outcome = await saveMeasured(values, chosen, base, unit, erase).catch(() => ({ kind: 'failed' as const, staged: { saved: [], inserted: [] } }));
      if (outcome.kind === 'failed') {
        // Drafts stay for the next save. Only the person's own entries count as seen.
        step({ type: 'failed', chosen, seen: seenAfterFailure(state.current!.seen, values, chosen, outcome.staged) });
        return false;
      }
      // An immediate save may see an earlier save's unanswered write.
      // Retry behind it before treating the change as a conflict.
      const again = atOnce ? outcome.changed : [];
      const refused = new Set([...outcome.refused, ...again]);
      const settled = new Set([...chosen].filter((f) => !refused.has(f)));
      // Never replace a box typed in since this save began.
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
      if (waistKept && !pageView.savedCounted && resultsFor(record, unit)?.whtr) {
        pageView.savedCounted = true;
        trackProductEvent('waist_widget_saved');
      }
      if (again.length > 0) void save(again);
      // A refused entry, including one typed under an older erase, blocks the next step.
      return refused.size === 0 && state.current!.unsaved.size === 0;
    };
    const next = atOnce ? run() : queue.current.then(run);
    queue.current = (atOnce ? Promise.all([queue.current, next]) : next).catch(() => undefined);
    return next.catch(() => false);
  };
  return save;
}

