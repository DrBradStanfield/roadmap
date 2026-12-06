/**
 * US-12 AC13: a PDF page's text past the server's text-page cap is cut at a
 * space and marked truncated, so one dense page never fails a whole batch.
 * US-12 AC35: the text sent keeps the page's rows and columns.
 * pdf.js is faked: only getTextContent matters for a text page.
 */
import { describe, it, expect, vi } from 'vitest';
import { IMPORT_LIMITS } from '@roadmap/health-core/import-hints';

type Run = { str: string; transform?: number[]; width?: number; height?: number };
/** Each page's runs, in page order. */
const doc = vi.hoisted(() => ({ pages: [] as Run[][] }));
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: Promise.resolve({
    get numPages() { return doc.pages.length; },
    getPage: async (i: number) => ({ getTextContent: async () => ({ items: doc.pages[i - 1] }), cleanup: () => {} }),
  }), destroy: async () => {} }),
}));
/** A run as pdf.js places it: 10 points high, at (x, y), y up. */
const at = (str: string, x: number, y: number): Run => ({ str, transform: [10, 0, 0, 10, x, y], width: str.length * 5, height: 10 });
const { extractFromPdf: read } = await import('./pdf-extract');
const { PDF_READ_RULES } = await import('./pdf-read-rules');
/** The read as the upload bundle calls it, with the website's limits (US-12 AC33). */
const extractFromPdf = (file: File, signal?: AbortSignal) => read(file, PDF_READ_RULES, signal);

describe('US-12 AC13: extractFromPdf cuts a page past the text-page cap', () => {
  it('keeps a normal page whole, one line per row and a TAB between columns (AC35)', async () => {
    doc.pages = [[
      at('Ferritin', 72, 700), at('85', 200, 700), at('ug/L', 260, 700), at('30 - 400', 340, 700),
      at('HbA1c', 72, 680), at('38', 200, 680), at('mmol/mol', 260, 680), at('20 - 41', 340, 680),
    ]];
    expect(await extractFromPdf(new File([], 'a.pdf'))).toEqual({
      pages: [{ type: 'text', content: '[Page 1/1]\nFerritin\t85\tug/L\t30 - 400\nHbA1c\t38\tmmol/mol\t20 - 41' }],
      truncated: false,
    });
  });
  it('drops a header repeated on each page after the first, and labels each page (AC35)', async () => {
    const page = (row: Run[]) => [at('Example Pathology: cumulative report', 72, 780), ...row];
    doc.pages = [page([at('Sodium', 72, 700), at('139 mmol/L', 200, 700)]), page([at('Potassium', 72, 700), at('4.1 mmol/L', 200, 700)])];
    expect((await extractFromPdf(new File([], 'b.pdf'))).pages).toEqual([
      { type: 'text', content: '[Page 1/2]\nExample Pathology: cumulative report\nSodium\t139 mmol/L' },
      { type: 'text', content: '[Page 2/2]\nPotassium\t4.1 mmol/L' },
    ]);
  });
  it('decides text or scan on the runs joined by spaces, as before AC35', async () => {
    // pdf.js sends the spaces between cells as runs of their own: joined, 54 characters, a text page; laid out, 38.
    const gap = (x: number) => at('   ', x, 700);
    doc.pages = [[at('Haemoglobin (Hb)', 72, 700), gap(160), at('128', 200, 700), gap(220), at('g/L', 260, 700), gap(280), at('115 - 165', 340, 700), gap(400), at('131', 440, 700)]];
    expect((await extractFromPdf(new File([], 'c.pdf'))).pages).toEqual([
      { type: 'text', content: '[Page 1/1]\nHaemoglobin (Hb)\t128\tg/L\t115 - 165\t131' },
    ]);
  });
  it('places only runs with a position: marked content (no transform) adds nothing (AC35)', async () => {
    doc.pages = [[at('Ferritin', 72, 700), { str: 'unplaced text with no transform at all' }, at('85 ug/L (30 - 400)', 200, 700)]];
    expect((await extractFromPdf(new File([], 'd.pdf'))).pages).toEqual([{ type: 'text', content: '[Page 1/1]\nFerritin\t85 ug/L (30 - 400)' }]);
  });
  it('cuts a page past the cap at a line end, within the cap, and marks it truncated', async () => {
    doc.pages = [Array.from({ length: 8000 }, (_, k) => at('Ferritin 85 ug/L', 72, 100_000 - 12 * k))];
    const { pages, truncated } = await extractFromPdf(new File([], 'dense.pdf'));
    expect(truncated).toBe(true);
    expect(pages[0].content.length).toBeLessThanOrEqual(IMPORT_LIMITS.websiteTextPageChars);
    const kept = pages[0].content.slice('[Page 1/1]\n'.length);
    expect(kept.length).toBeGreaterThan(IMPORT_LIMITS.websiteTextPageChars - 30);
    // A prefix of the page's lines that ends where a line does.
    expect(doc.pages[0].map(i => i.str).join('\n').startsWith(kept + '\n')).toBe(true);
  });
});
