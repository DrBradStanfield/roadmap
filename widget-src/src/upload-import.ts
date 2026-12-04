/**
 * The upload window's lazy chunk (UploadModal, its flow and the upload engine, upload-entry.ts; US-12 AC34).
 * The first attempt imports it by name, so the build emits it and the chunk shares the entry's modules. A
 * browser keeps a failed module load failed for that URL, so a later attempt asks for the same built file,
 * beside the entry, under `?retry=<attempt>` (`retryUrl`). The chunk imports the entry by its plain relative
 * name, so a retried chunk shares the one entry and its React. Its own module so tests can stand in for the network.
 */
import { retryUrl } from './lib/retrying-import';

/** The built chunk's file on the storefront (chunkFileNames in vite.config.shopify-prod.ts); the Pages build
 *  writes its hashed name here (lazyChunkNames in vite.shared.ts). */
const UPLOAD_CHUNK = 'health-plan-v2-UploadModal.js';

export type UploadCode = typeof import('./components/UploadModal');

export function importUpload(attempt: number): Promise<UploadCode> {
  return attempt === 0 ? import('./components/UploadModal') : import(/* @vite-ignore */ retryUrl(import.meta.url, UPLOAD_CHUNK, attempt));
}
