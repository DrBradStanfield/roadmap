/**
 * The history charts' lazy chunk (HistoryPanel, with chart.js; US-62 AC53). The first attempt imports
 * it by name, so the build emits it. A browser keeps a failed module load failed for that URL, so a
 * later attempt asks for the same built file, beside the entry, under `?retry=<attempt>`. The chunk
 * imports the entry by its plain relative name, which the query does not change, so a retried chunk
 * shares the one entry and its React. Its own module so tests can stand in for the network.
 */
import { retryUrl } from '../lib/retrying-import';

/** The built chunk's file on the storefront (chunkFileNames in vite.config.shopify-prod.ts). */
const HISTORY_CHUNK = 'health-plan-v2-HistoryPanel.js';

export type HistoryCode = typeof import('./HistoryPanel');

export function importHistory(attempt: number): Promise<HistoryCode> {
  return attempt === 0 ? import('./HistoryPanel') : import(/* @vite-ignore */ retryUrl(import.meta.url, HISTORY_CHUNK, attempt));
}
