/**
 * The upload flow's code, a lazy chunk of the tool's build (upload-import.ts): the file readers (ZIP, photo,
 * .docx, with JSZip and the PDF reader each in a lazy chunk of its own), the shared Save and its review. No React,
 * no UI. Its one state is each chunk's failure count, so a retry asks under a new URL (US-12 AC33).
 */
import { getZipEntries } from './lib/zip-extract';
import { resizeImage, isImage } from './lib/image-resize';
import { docxToText } from './lib/docx-extract';
import { isPdf } from './lib/file-kinds';
import { PDF_READ_RULES } from './lib/pdf-read-rules';
import { retryingImport, retryUrl } from './lib/retrying-import';
import { zipReader } from './lib/zip-reader';
// The shared upload Save and its review (health-core), here so only a page that uploads loads them (mount 3a).
import { uploadSave } from '@roadmap/health-core/upload-save';
import { uploadReview } from '@roadmap/health-core/upload-review';

/** The PDF reader's built file, beside this chunk (chunkFileNames in vite.config.shopify-prod.ts and vite.config.standalone.ts). */
const PDF_CHUNK = 'health-plan-v2-pdf-extract.js';

/** The PDF reader, pdf.js and its inlined worker (most of the upload's bytes), is a lazy chunk: a photo or
 *  .docx upload never fetches it. The upload fetches it before a run reads anything, for a pick with a PDF or a
 *  ZIP that holds one, and the browser keeps the module once fetched (US-12 AC33). After a failed fetch, the chunk
 *  by its fixed name under a new URL beside this chunk (`retryUrl` is string-built: Vite froze a `new URL` template
 *  once). */
const pdfReader = retryingImport<typeof import('./lib/pdf-extract')>(
  () => import('./lib/pdf-extract'),
  (attempt) => import(/* @vite-ignore */ retryUrl(import.meta.url, PDF_CHUNK, attempt)),
);
const loadPdfReader = async () => { await pdfReader(); };
const loadZipReader = async () => { await zipReader(); };
const extractFromPdf = async (file: File, signal?: AbortSignal) => (await pdfReader()).extractFromPdf(file, PDF_READ_RULES, signal);

export { extractFromPdf, loadPdfReader, loadZipReader, isPdf, getZipEntries, resizeImage, isImage, docxToText, uploadSave, uploadReview };

/** What the tool reads from this chunk once loaded (lib/upload-bundle.ts): its readers, Save and review. */
export type HealthUploadAPI = typeof import('./upload-entry');
