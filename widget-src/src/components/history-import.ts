// Attempt 0 imports by name so the build emits the chunk.
// Browsers cache a failed module load per URL, so later attempts add ?retry=<attempt>.
import { retryUrl } from '../lib/retrying-import';

// Must match chunkFileNames in vite.config.shopify-prod.ts.
const HISTORY_CHUNK = 'health-plan-v2-HistoryPanel.js';

export type HistoryCode = typeof import('./HistoryPanel');

// Keep the query on the chunk alone so retries share the same entry and React.
export function importHistory(attempt: number): Promise<HistoryCode> {
  return attempt === 0 ? import('./HistoryPanel') : import(/* @vite-ignore */ retryUrl(import.meta.url, HISTORY_CHUNK, attempt));
}
