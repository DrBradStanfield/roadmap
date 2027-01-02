import { useEffect, useRef } from 'react';
import { BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY } from './browser-keys';
import { OWN_SCREEN } from './host-page';
import { draftKeys } from './storage';

const places = new Set<() => boolean>();

/** Whether anything typed or uploaded waits outside the record (US-09 AC89a). Saves none of it. */
export function hasUnfinished(): boolean {
  return [...places].some((holds) => holds())
    || draftKeys(BT_TIMELINE_DRAFT_KEY).length + draftKeys(VITALS_DRAFT_KEY).length > 0 // the tables' own, another tab's too
    || [...document.querySelectorAll('[aria-invalid="true"]')].some((box) => box.closest(OWN_SCREEN)); // text a box of ours could not take
}

/** Each place that holds input before the record does joins with its own answer. */
export function useUnfinished(holds: () => boolean): void {
  const latest = useRef(holds);
  latest.current = holds;
  useEffect(() => {
    const now = () => latest.current();
    places.add(now);
    return () => { places.delete(now); };
  }, []);
}
