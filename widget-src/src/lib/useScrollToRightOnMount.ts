import { useEffect, useRef } from 'react';

/**
 * Scrolls the returned element to its rightmost position on first mount —
 * once. Subsequent dep changes don't re-yank the scroll so the user isn't
 * pulled away from their current view when new data arrives.
 *
 * Defaults a grid that mounts visible to its newest column (draft / right
 * edge). The vitals and blood grids (StartingInfoVitals, BloodTestTimeline)
 * mount inside My health's hidden table, so this leaves them alone; the
 * table's landing places them when it shows.
 */
export function useScrollToRightOnMount<T extends HTMLElement>(deps: unknown[]) {
  const ref = useRef<T | null>(null);
  const didRef = useRef(false);
  useEffect(() => {
    if (didRef.current) return;
    const el = ref.current;
    if (!el) return;
    // Apply once, when the scroller actually overflows. The matrix can mount
    // inside an opacity reveal (`.stage-reveal`) and other effects in the same
    // commit (focus chains, late layout) can clobber an eagerly-set scrollLeft,
    // so we re-assert across a few delayed ticks rather than a single shot.
    // Idempotent: each tick bails once `didRef` is set and only ever pins to
    // the right edge, so the user is never yanked away after they scroll.
    const timers: number[] = [];
    // A scroller mounted hidden (My health's table before it shows) is left to whoever shows it
    // (useValuePage lands it on a whole column): a later tick would pin it back to the right edge.
    const apply = () => {
      if (didRef.current) return;
      if (!el.getClientRects().length) { didRef.current = true; return; }
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      el.scrollLeft = max;
    };
    // Spread attempts past the 300ms reveal so a late layout/focus can't win.
    [0, 60, 160, 320, 480].forEach(ms =>
      timers.push(window.setTimeout(() => { apply(); if (ms >= 320) didRef.current = true; }, ms)),
    );
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}
