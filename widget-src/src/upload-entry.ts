import { getZipEntries } from './lib/zip-extract';
import { resizeImage, isImage } from './lib/image-resize';
import { docxToText } from './lib/docx-extract';
import { isPdf } from './lib/file-kinds';
import { PDF_READ_RULES } from './lib/pdf-read-rules';
import { retryingImport, retryUrl } from './lib/retrying-import';
import { zipReader } from './lib/zip-reader';
import { uploadSave } from '@roadmap/health-core/upload-save';
import { uploadReview } from '@roadmap/health-core/upload-review';

/** Must match chunkFileNames in vite.config.shopify-prod.ts and vite.config.standalone.ts. */
const PDF_CHUNK = 'health-plan-v2-pdf-extract.js';

// Retry failed fetches under a new URL beside this chunk.
// Build it as a string because Vite can freeze a `new URL` template.
const pdfReader = retryingImport<typeof import('./lib/pdf-extract')>(
  () => import('./lib/pdf-extract'),
  (attempt) => import(/* @vite-ignore */ retryUrl(import.meta.url, PDF_CHUNK, attempt)),
);
// Load before reading any files if the selection includes a PDF, even inside a ZIP.
const loadPdfReader = async () => { await pdfReader(); };
const loadZipReader = async () => { await zipReader(); };
const extractFromPdf = async (file: File, signal?: AbortSignal) => (await pdfReader()).extractFromPdf(file, PDF_READ_RULES, signal);

export { extractFromPdf, loadPdfReader, loadZipReader, isPdf, getZipEntries, resizeImage, isImage, docxToText, uploadSave, uploadReview };

export type HealthUploadAPI = typeof import('./upload-entry');
