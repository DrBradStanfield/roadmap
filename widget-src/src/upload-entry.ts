/**
 * Entry point for the health-upload.js bundle, an ES module. Exposes window.HealthUpload: the file readers
 * (ZIP, photo, .docx, and PDF through its lazy chunk), the shared Save and its review. No React, no UI.
 * Its one state is the PDF chunk's failure count, so a retry asks under a new URL (US-12 AC33).
 */
import { getZipEntries } from './lib/zip-extract';
import { resizeImage, isImage } from './lib/image-resize';
import { docxToText } from './lib/docx-extract';
import { isPdf } from './lib/file-kinds';
import { PDF_READ_RULES } from './lib/pdf-read-rules';
import { retryingImport } from './lib/retrying-import';
// The shared upload Save and its review (health-core), here so only a page that uploads loads them (mount 3a).
import { uploadSave } from '@roadmap/health-core/upload-save';
import { uploadReview } from '@roadmap/health-core/upload-review';

/** The PDF reader, pdf.js and its inlined worker (most of this bundle's bytes), is a lazy chunk: a photo or
 *  .docx upload never fetches it. The upload fetches it before a run reads anything, for a pick with a PDF or a
 *  ZIP, and the browser keeps the module once fetched (US-12 AC33). */
// Held apart: Vite rewrites `new URL(<template>, import.meta.url)` as an asset reference, which froze the retry count.
const bundleUrl = import.meta.url;
/** After a failed fetch, the chunk by its fixed name under a new URL beside this bundle (vite.config.upload.ts chunkFileNames). */
const pdfReader = retryingImport<typeof import('./lib/pdf-extract')>(
  () => import('./lib/pdf-extract'),
  (attempt) => import(/* @vite-ignore */ new URL(`./health-upload-pdf-extract.js?retry=${attempt}`, bundleUrl).href),
);
const loadPdfReader = async () => { await pdfReader(); };
const extractFromPdf = async (file: File, signal?: AbortSignal) => (await pdfReader()).extractFromPdf(file, PDF_READ_RULES, signal);

export { extractFromPdf, loadPdfReader, isPdf, getZipEntries, resizeImage, isImage, docxToText, uploadSave, uploadReview };

const api = { extractFromPdf, loadPdfReader, isPdf, getZipEntries, resizeImage, isImage, docxToText, uploadSave, uploadReview };

/** What the main widget bundle reads from `window.HealthUpload` (UploadModal), typed from this bundle's own functions. */
export type HealthUploadAPI = typeof api;

declare global {
  interface Window { HealthUpload?: HealthUploadAPI }
}

// Expose on window for the main widget bundle to access
window.HealthUpload = api;
