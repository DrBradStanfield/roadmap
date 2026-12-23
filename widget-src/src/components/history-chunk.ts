// React keeps a lazy component's failed load for good.
// Take it once per mount (`useState(take)`) to retry on the next opening, never in a loop.
import { lazy, type LazyExoticComponent } from 'react';
import { retryingImport } from '../lib/retrying-import';
import { importHistory, type HistoryCode } from './history-import';

const loadHistory = retryingImport(() => importHistory(0), importHistory);

type Part = 'TimeSeriesChart' | 'MixedUnitsNote';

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
