/**
 * The limits the website's PDF read is held to, handed to the PDF chunk (pdf-extract.ts) by the upload
 * bundle, so the chunk imports nothing the bundle also holds and each loads, or loads again, on its own
 * (US-12 AC9, AC13, AC33, AC35).
 */
import { IMPORT_LIMITS } from '@roadmap/health-core/import-hints';
import { layoutPdfPage } from '@roadmap/health-core/pdf-layout';
import { pdfRenderScaleFor, UPLOAD_LIMITS } from '@roadmap/health-core/upload-rules';
import { cutText } from '@roadmap/health-core/cut-text';
import type { PdfReadRules } from './pdf-extract';

export const PDF_READ_RULES: PdfReadRules = {
  maxPages: IMPORT_LIMITS.websitePdfPages,
  maxPageChars: IMPORT_LIMITS.websiteTextPageChars,
  textThreshold: UPLOAD_LIMITS.web.textPageThreshold,
  renderScale: pdfRenderScaleFor,
  pdfJpegQuality: UPLOAD_LIMITS.web.pdfJpegQuality,
  cutText,
  layoutPage: layoutPdfPage,
};
