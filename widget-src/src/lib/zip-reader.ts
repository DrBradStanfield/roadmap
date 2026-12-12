/**
 * JSZip, which reads a ZIP and a .docx, is a lazy chunk of the upload code: a photo or PDF upload never fetches it
 * (US-12 AC33). The upload fetches it before a run reads anything, for a pick with a ZIP or a .docx (useUploadFlow
 * `begin`), so one that will not load refuses the run as the PDF reader does. After a failed fetch, the chunk by its
 * fixed name under a new URL beside this chunk (retrying-import.ts).
 */
import { retryingImport, retryUrl } from './retrying-import';

/** The chunk's built file (chunkFileNames in vite.config.shopify-prod.ts; Pages hashes it, vite.shared.ts lazyChunkNames). */
const ZIP_CHUNK = 'health-plan-v2-jszip.js';

export const zipReader = retryingImport<typeof import('./jszip')>(
  () => import('./jszip'),
  (attempt) => import(/* @vite-ignore */ retryUrl(import.meta.url, ZIP_CHUNK, attempt)),
);
