/**
 * Client-side PDF text/image extraction using pdfjs-dist.
 * A lazy chunk of the upload chunk (upload-entry.ts), loaded only to read a PDF (US-12 AC33).
 */
import { WITH_RESOLVERS_PREFIX } from './promise-with-resolvers'; // must precede pdfjs-dist
import * as pdfjsLib from 'pdfjs-dist';
import workerCode from 'pdfjs-dist/build/pdf.worker.min.mjs?raw';
import type { PdfFragment } from '@roadmap/health-core/pdf-layout';

// Inline the pdf.js worker as a blob URL so it works from any CDN origin.
// The ?raw import inlines the worker source at build time.
// The worker gets the Promise.withResolvers fallback ahead of its own code.
const workerBlob = new Blob([WITH_RESOLVERS_PREFIX, workerCode], { type: 'application/javascript' });
pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(workerBlob);

/** A scanned page's longest rendered side in pixels, the iPhone app's cap (LabFileReader.jpegPage; US-12 AC22). */
const MAX_RENDER_SIDE = 2000;

/** 1.5x, or less when 1.5x would put a side past MAX_RENDER_SIDE: a photo saved as a PDF has a page as large as its pixels. */
const renderScale = ({ width, height }: { width: number; height: number }) => Math.min(1.5, MAX_RENDER_SIDE / Math.max(width, height));

/** The read's limits, from the caller (pdf-read-rules.ts): this chunk imports nothing the upload bundle holds (US-12 AC33). */
export interface PdfReadRules {
  /** Pages read; more are counted as truncated (AC9). */
  maxPages: number;
  /** A text page's characters, its label included (AC13). */
  maxPageChars: number;
  /** A page whose joined runs hold more characters than this is read as text, else rendered as a scan (US-52 AC24). */
  textThreshold: number;
  cutText: (text: string, max: number) => string;
  /** A text page as today's text with some spaces made TABs or line breaks (rows and columns kept); null when it cannot keep today's order (AC35). */
  layoutPage: (fragments: PdfFragment[]) => string | null;
}

/** A pdf.js text run: transform [a, b, c, d, x, y] in PDF user space. */
interface TextRun { str?: string; transform?: number[]; width?: number; height?: number }

/** pdf.js's runs as positioned fragments; null when a run with text has no position to place it by. */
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
  content: string;
  mimeType?: string;
}

/**
 * Extract content from a PDF file. Returns an array of page content blocks.
 * Text-based pages → text content (cheaper LLM call).
 * Scanned/image pages → JPEG base64 (vision LLM call).
 * `truncated`: the PDF had more pages than the website reads (US-12 AC9), or
 * a page's text ran past the server's text-page cap and was cut (AC13).
 */
export async function extractFromPdf(file: File, rules: PdfReadRules, signal?: AbortSignal): Promise<{ pages: PageContent[]; truncated: boolean }> {
  const arrayBuffer = await file.arrayBuffer();
  if (signal?.aborted) throw new Error('stopped'); // not throwIfAborted: Safari before 15.4 lacks it
  // pdf.js starts a worker for each document: release it once read or failed (AC7a), or when the read is stopped (AC7b).
  const task = pdfjsLib.getDocument({ data: arrayBuffer });
  signal?.addEventListener('abort', () => void task.destroy(), { once: true });
  try {
    return await readPdf(await task.promise, rules);
  } finally {
    await task.destroy();
  }
}

async function readPdf(pdf: pdfjsLib.PDFDocumentProxy, { maxPages, maxPageChars, textThreshold, cutText, layoutPage }: PdfReadRules): Promise<{ pages: PageContent[]; truncated: boolean }> {
  const pageCount = Math.min(pdf.numPages, maxPages);
  const pages: PageContent[] = [];
  let cut = false;

  for (let i = 1; i <= pageCount; i++) {
    const page = await pdf.getPage(i);

    // Try text extraction first. Text or scan is decided on the runs joined by spaces, as before AC35,
    // and it is sent as that joined text whenever the layout gives none (AC35).
    const runs = (await page.getTextContent()).items as TextRun[];
    const joined = runs.map(run => run.str || '').join(' ').trim();
    if (joined.length > textThreshold) {
      const fragments = fragmentsOf(runs);
      const text = (fragments && layoutPage(fragments)) || joined;
      const label = `[Page ${i}/${pdf.numPages}]\n`;
      const kept = cutText(text, maxPageChars - label.length);
      cut ||= kept.length < text.length;
      pages.push({ type: 'text', content: label + kept });
    } else {
      // Scanned page — render to canvas → JPEG
      const viewport = page.getViewport({ scale: renderScale(page.getViewport({ scale: 1 })) });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Failed to get canvas 2D context');
      await page.render({ canvasContext: ctx, viewport }).promise;
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      const base64 = dataUrl.split(',')[1];
      // Release GPU-backed pixel buffer immediately
      canvas.width = 0;
      canvas.height = 0;
      pages.push({ type: 'image', content: base64, mimeType: 'image/jpeg' });
    }

    page.cleanup();
  }

  return { pages, truncated: pdf.numPages > pageCount || cut };
}
