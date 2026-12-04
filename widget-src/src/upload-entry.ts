/**
 * Entry point for the health-upload.js bundle (an ES module; its PDF reader is a lazy chunk).
 * Exposes window.HealthUpload with file processing functions.
 * No React, no UI — pure processing logic only.
 */
import { getZipEntries } from './lib/zip-extract';
import { resizeImage, isImage } from './lib/image-resize';
import { docxToText } from './lib/docx-extract';
import { isPdf } from './lib/file-kinds';
import { PDF_READ_RULES } from './lib/pdf-read-rules';
// The shared upload Save and its review (health-core), here so only a page that uploads loads them (mount 3a).
import { uploadSave } from '@roadmap/health-core/upload-save';
import { uploadReview } from '@roadmap/health-core/upload-review';

/** The PDF reader, pdf.js and its inlined worker (most of this bundle's bytes), is a lazy chunk: a photo,
 *  ZIP or .docx upload never fetches it. The upload fetches it before a PDF's read starts its time limit,
 *  and the browser keeps the module once fetched (US-12 AC33). */
let pdfFailures = 0;
// Held apart: Vite rewrites `new URL(<template>, import.meta.url)` as an asset reference, which froze the retry count.
const bundleUrl = import.meta.url;
/** The chunk by its literal import (so the build emits it), or, after a failed fetch, which the browser keeps,
 *  by its fixed name under a new URL beside this bundle (vite.config.upload.ts chunkFileNames). */
const pdfReader = (): Promise<typeof import('./lib/pdf-extract')> =>
  (pdfFailures
    ? import(/* @vite-ignore */ new URL(`./health-upload-pdf-extract.js?retry=${pdfFailures}`, bundleUrl).href)
    : import('./lib/pdf-extract')
  ).catch((err: unknown) => { pdfFailures++; throw err; });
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
