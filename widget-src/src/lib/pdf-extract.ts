import { WITH_RESOLVERS_PREFIX } from './promise-with-resolvers'; // must precede pdfjs-dist
import * as pdfjsLib from 'pdfjs-dist';
import workerCode from 'pdfjs-dist/build/pdf.worker.min.mjs?raw';
import { largestImageShare } from './pdf-image-share';
import type { PdfPageMode } from '@roadmap/health-core/upload-rules';
import type { PdfFragment } from '@roadmap/health-core/pdf-layout';

// Inline the pdf.js worker as a blob URL for any CDN origin, with the Promise.withResolvers polyfill first.
const workerBlob = new Blob([WITH_RESOLVERS_PREFIX, workerCode], { type: 'application/javascript' });
pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(workerBlob);

/** Passed by the caller so this lazy chunk imports nothing from the upload bundle. */
export interface PdfReadRules {
  maxPages: number;
  /** Characters per text page, including its label. */
  maxPageChars: number;
  /** Use text only when runs joined by spaces exceed this character count. */
  textThreshold: number;
  pictureNote: string;
  pageMode: (textLength: number, pictureShare: number) => PdfPageMode;
  renderScale: (page: { width: number; height: number }) => number;
  pdfJpegQuality: number;
  cutText: (text: string, max: number) => string;
  /** Replace spaces with tabs or line breaks. Return null if text order cannot be kept. */
  layoutPage: (fragments: PdfFragment[]) => string | null;
}

/** A pdf.js text run: transform [a, b, c, d, x, y] in PDF user space. */
interface TextRun { str?: string; transform?: number[]; width?: number; height?: number }

function fragmentsOf(runs: TextRun[]): PdfFragment[] | null {
  const fragments: PdfFragment[] = [];
  for (const { str, transform: t, width, height } of runs) {
    if (!str) continue;
    if (!t) return null;
    fragments.push({ text: str, x: t[4], y: t[5], width: width ?? 0, height: height || Math.hypot(t[2], t[3]), angle: (Math.atan2(t[1], t[0]) * 180) / Math.PI });
  }
  return fragments;
}

export interface PageContent {
  type: 'text' | 'image';
  /** Labelled text or base64 JPEG without the data URL prefix. */
  content: string;
  mimeType?: string;
}

// truncated covers both skipped pages and text cut to the server cap.
export async function extractFromPdf(file: File, rules: PdfReadRules, signal?: AbortSignal): Promise<{ pages: PageContent[]; truncated: boolean }> {
  const arrayBuffer = await file.arrayBuffer();
  if (signal?.aborted) throw new Error('stopped'); // not throwIfAborted: Safari before 15.4 lacks it
  // pdf.js starts a worker per document. Destroy it on finish, error, or abort.
  const task = pdfjsLib.getDocument({ data: arrayBuffer });
  signal?.addEventListener('abort', () => void task.destroy(), { once: true });
  try {
    return await readPdf(await task.promise, rules);
  } finally {
    await task.destroy();
  }
}

/** The page as a base64 JPEG. */
async function pagePicture(page: pdfjsLib.PDFPageProxy, { renderScale, pdfJpegQuality }: PdfReadRules): Promise<string> {
  const viewport = page.getViewport({ scale: renderScale(page.getViewport({ scale: 1 })) });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to get canvas 2D context');
    await page.render({ canvasContext: ctx, viewport }).promise;
    const base64 = canvas.toDataURL('image/jpeg', pdfJpegQuality).split(',')[1];
    if (!base64) throw new Error('Failed to encode image');
    return base64;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function readPdf(pdf: pdfjsLib.PDFDocumentProxy, rules: PdfReadRules): Promise<{ pages: PageContent[]; truncated: boolean }> {
  const { maxPages, maxPageChars, textThreshold, pageMode, cutText, layoutPage } = rules;
  const pageCount = Math.min(pdf.numPages, maxPages);
  const pages: PageContent[] = [];
  let cut = false;

  for (let i = 1; i <= pageCount; i++) {
    const page = await pdf.getPage(i);

    const runs = (await page.getTextContent()).items as TextRun[];
    const joined = runs.map(run => run.str || '').join(' ').trim();
    const share = joined.length > textThreshold ? await largestImageShare(page).catch(() => 0) : 0;
    const mode = pageMode(joined.length, share);
    if (mode !== 'image') {
      const fragments = fragmentsOf(runs);
      const text = (fragments && layoutPage(fragments)) || joined;
      const label = `[Page ${i}/${pdf.numPages}]\n`;
      const kept = cutText(text, maxPageChars - label.length);
      cut ||= kept.length < text.length;
      pages.push({ type: 'text', content: label + kept });
    }
    if (mode !== 'text') {
      const base64 = await pagePicture(page, rules).catch((err: unknown) => {
        if (mode === 'image') throw err;
        return null; // the page's text is already kept
      });
      if (base64) {
        if (mode === 'both') pages.push({ type: 'text', content: rules.pictureNote });
        pages.push({ type: 'image', content: base64, mimeType: 'image/jpeg' });
      }
    }

    page.cleanup();
  }

  return { pages, truncated: pdf.numPages > pageCount || cut };
}
