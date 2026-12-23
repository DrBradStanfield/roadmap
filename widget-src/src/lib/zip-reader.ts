// Load only for a ZIP or .docx, before the run reads anything; refuse the run if it fails.
import { retryingImport, retryUrl } from './retrying-import';

// Must match Shopify's chunk filename; lazyChunkNames rewrites this literal for Pages' hashed build.
const ZIP_CHUNK = 'health-plan-v2-jszip.js';

export const zipReader = retryingImport<typeof import('./jszip')>(
  () => import('./jszip'),
  (attempt) => import(/* @vite-ignore */ retryUrl(import.meta.url, ZIP_CHUNK, attempt)),
);
