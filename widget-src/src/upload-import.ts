// Keep the first import literal so the build emits the chunk. Browsers can cache failures.
// Change only the chunk URL on retry so it shares the same entry and React.
import { retryUrl } from './lib/retrying-import';

// Must match chunkFileNames in vite.config.shopify-prod.ts.
// lazyChunkNames in vite.shared.ts rewrites this to the hashed name for Pages.
const UPLOAD_CHUNK = 'health-plan-v2-UploadModal.js';

export type UploadCode = typeof import('./components/UploadModal');

export function importUpload(attempt: number): Promise<UploadCode> {
  return attempt === 0 ? import('./components/UploadModal') : import(/* @vite-ignore */ retryUrl(import.meta.url, UPLOAD_CHUNK, attempt));
}
