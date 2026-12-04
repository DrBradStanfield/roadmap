/**
 * Lazy components from the history charts' chunk (US-62 AC53), for the value page and the history
 * window. One loader serves them all, so the chunk loads once: by name first, under `?retry=<n>` after
 * a failure (retryingImport). React keeps a lazy component's failed load for good, so the next caller
 * after a failure gets a new lazy, which asks again; after a good load every caller gets the same one,
 * which draws at once. A caller takes its component once per mount (`useState(take)`), so a failure is
 * asked again on the next opening, never in a loop.
 */
import { lazy, type LazyExoticComponent } from 'react';
import { retryingImport } from '../lib/retrying-import';
import { importHistory, type HistoryCode } from './history-import';

const loadHistory = retryingImport(() => importHistory(0), importHistory);

type Part = 'TimeSeriesChart' | 'MixedUnitsNote' | 'HistoryPanel';

export function historyLazy<K extends Part>(part: K): () => LazyExoticComponent<HistoryCode[K]> {
  let current: LazyExoticComponent<HistoryCode[K]> | null = null;
  return () => {
    if (current) return current;
    const made = lazy(() => loadHistory().then((code) => ({ default: code[part] }), (err: unknown) => {
      if (current === made) current = null;
      throw err;
    }));
    return (current = made);
  };
}
