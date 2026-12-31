// iOS Safari can send pagehide with no visibilitychange.

import { useEffect, useRef } from 'react';
import { recordFailure } from './error-diagnostics';
import { flushRoadmapStoreSync } from './roadmap-data';
import { Sentry } from './sentry';
import { ownLogOffHasBegun } from './storage';

/** `closing` means beforeunload or pagehide. */
export type HideStage = (closing: boolean) => void;

const stages = new Set<{ stage: HideStage }>();
const afters = new Set<{ after: () => void }>();

function run(closing: boolean): void {
  // Stage all waiting saves before the flush. One failure must not stop the others.
  // After this page's own log-off nothing in its forms may reach the record (US-09 AC89a).
  for (const { stage } of ownLogOffHasBegun() ? [] : [...stages]) {
    try { stage(closing); }
    catch (error) { Sentry.captureException(recordFailure(error, 'Page-hide save failed'), { tags: { area: 'page-hide' } }); }
  }
  flushRoadmapStoreSync();
  if (!closing) for (const { after } of [...afters]) after();
}
const onClose = () => run(true);
const onHidden = () => { if (document.visibilityState === 'hidden') run(false); };

function listen(on: boolean): void {
  const method = on ? 'addEventListener' : 'removeEventListener';
  window[method]('beforeunload', onClose);
  window[method]('pagehide', onClose);
  document[method]('visibilitychange', onHidden);
}

function hold<T>(set: Set<T>, entry: T): () => void {
  if (stages.size + afters.size === 0) listen(true);
  set.add(entry);
  return () => {
    if (set.delete(entry) && stages.size + afters.size === 0) listen(false);
  };
}

export const onPageHide = (stage: HideStage): (() => void) => hold(stages, { stage });

/** Runs after the flush on a hidden page only. */
export const afterPageHide = (after: () => void): (() => void) => hold(afters, { after });

export function useOnPageHide(stage: HideStage): void {
  const latest = useRef(stage);
  latest.current = stage;
  useEffect(() => onPageHide((closing) => latest.current(closing)), []);
}
