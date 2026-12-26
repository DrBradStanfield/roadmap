import { useEffect, useRef } from 'react';
import { BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY } from './browser-keys';
import { safeGetItem } from './storage';

const places = new Set<() => boolean>();

/** Whether anything typed or uploaded waits outside the record (US-09 AC89a). Saves none of it. */
export function hasUnfinished(): boolean {
  return [...places].some((holds) => holds())
    || (safeGetItem(BT_TIMELINE_DRAFT_KEY) ?? safeGetItem(VITALS_DRAFT_KEY)) !== null // the tables' own, another tab's too
    || document.querySelector('[aria-invalid="true"]') !== null; // text a box could not take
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
