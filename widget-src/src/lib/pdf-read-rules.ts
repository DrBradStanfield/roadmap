// Keep shared imports out of the PDF chunk so it and the upload bundle
// can each load or reload on their own.
import { IMPORT_LIMITS } from '@roadmap/health-core/import-hints';
import { layoutPdfPage } from '@roadmap/health-core/pdf-layout';
import { pdfPageMode, pdfRenderScaleFor, UPLOAD_LIMITS } from '@roadmap/health-core/upload-rules';
import { cutText } from '@roadmap/health-core/cut-text';
import type { PdfReadRules } from './pdf-extract';

export const PDF_READ_RULES: PdfReadRules = {
  maxPages: IMPORT_LIMITS.websitePdfPages,
  maxPageChars: IMPORT_LIMITS.websiteTextPageChars,
  textThreshold: UPLOAD_LIMITS.web.textPageThreshold,
  pageMode: pdfPageMode,
  renderScale: pdfRenderScaleFor,
  pdfJpegQuality: UPLOAD_LIMITS.web.pdfJpegQuality,
  cutText,
  layoutPage: layoutPdfPage,
};
