/**
 * US-12 AC13: a PDF page's text past the server's text-page cap is cut at a
 * space and marked truncated, so one dense page never fails a whole batch.
 * US-12 AC35: the text sent keeps the page's rows and columns; a line that is not one stream-order
 * run splits into its runs, and a page that is not clean goes as the old joined text.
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
  it('keeps every line on every page: a header and a result repeated across visits are never dropped (AC35)', async () => {
    const visit = (date: string) => ['Northside Lab', `Collected: ${date}`, 'Creatinine: 81 umol/L (60-110)'].map((t, k) => at(t, 40, 760 - 14 * k));
    doc.pages = [visit('01/02/2025'), visit('03/08/2025'), visit('05/01/2026')];
    expect((await extractFromPdf(new File([], 'b.pdf'))).pages.map(p => p.content)).toEqual(['01/02/2025', '03/08/2025', '05/01/2026'].map((d, k) =>
      `[Page ${k + 1}/3]\nNorthside Lab\nCollected: ${d}\nCreatinine: 81 umol/L (60-110)`));
  });
  it('keeps qualitative rows after a cover page, on each page they print (AC35)', async () => {
    const results = [['HIV Ab', 'Not detected'], ['Hep B sAg', 'Negative'], ['Culture', 'No growth']].flatMap(([n, v], k) => [at(n, 40, 700 - 14 * k), at(v, 200, 700 - 14 * k)]);
    doc.pages = [[at('Cover letter: your results follow on the next pages', 40, 700)], results, results];
    const sent = (await extractFromPdf(new File([], 'q.pdf'))).pages.map(p => p.content);
    expect(sent.slice(1)).toEqual(['[Page 2/3]', '[Page 3/3]'].map(label => `${label}\nHIV Ab\tNot detected\nHep B sAg\tNegative\nCulture\tNo growth`));
  });
  it('decides text or scan on the runs joined by spaces, as before AC35', async () => {
    // pdf.js sends the spaces between cells as runs of their own: joined, 54 characters, a text page; laid out, 38.
    const gap = (x: number) => at('   ', x, 700);
    doc.pages = [[at('Haemoglobin (Hb)', 72, 700), gap(160), at('128', 200, 700), gap(220), at('g/L', 260, 700), gap(280), at('115 - 165', 340, 700), gap(400), at('131', 440, 700)]];
    expect((await extractFromPdf(new File([], 'c.pdf'))).pages).toEqual([
      { type: 'text', content: '[Page 1/1]\nHaemoglobin (Hb)\t128\tg/L\t115 - 165\t131' },
    ]);
  });
  /** Pages that are not clean: each goes as the old join, byte for byte. */
  const lean = (str: string, x: number, y: number, deg: number): Run => {
    const r = (deg * Math.PI) / 180;
    return { str, transform: [10 * Math.cos(r), 10 * Math.sin(r), -10 * Math.sin(r), 10 * Math.cos(r), x, y], width: str.length * 5, height: 10 };
  };
  const SKEWED = [['Sodium', '140', 'mmol/L'], ['Potassium', '4.1', 'mmol/L'], ['Chloride', '104', 'mmol/L']]
    .flatMap((row, i) => row.map((c, k) => { const x = [40, 340, 400][k]; return lean(c, x, 700 - 12 * i - (x - 40) * Math.tan(1.5 * Math.PI / 180), -1.5); }));
  it.each([
    { name: 'a text layer leaning 1.5° (an OCR\'d scan)', runs: SKEWED },
    { name: 'a portrait header above a table turned 90°', runs: [at('Patient: Jane Example DOB 01/01/1960', 40, 780), ...Array.from({ length: 4 }, (_, i) => [lean('Haemoglobin', 100 + 14 * i, 100, 90), lean(String(130 + i), 100 + 14 * i, 300, 90)]).flat()] },
    { name: 'a run with no width', runs: [at('Sodium', 40, 700), { ...at('140', 200, 700), width: 0 }, at('mmol/L', 260, 700), at('135 - 145', 330, 700), at('reference interval for adults', 420, 700)] },
    { name: 'a run with text and no transform', runs: [at('Ferritin', 72, 700), { str: 'unplaced text with no transform at all' }, at('85 ug/L (30 - 400)', 200, 700)] },
  ])('sends the old joined text, byte for byte, when the page is not clean: $name (AC35)', async ({ runs }) => {
    doc.pages = [runs];
    expect((await extractFromPdf(new File([], 'u.pdf'))).pages).toEqual([{ type: 'text', content: `[Page 1/1]\n${runs.map(r => r.str).join(' ').trim()}` }]);
  });
  it.each([
    {
      name: 'a table stored column by column: one cell per line',
      runs: [['Test', 'Haemoglobin', 'Sodium', 'Potassium'], ['Result', '128', '139', '4.1'], ['Units', 'g/L', 'mmol/L', 'mmol/L']].flatMap((col, k) => col.map((c, i) => at(c, 72 + 130 * k, 700 - 14 * i))),
      lines: ['Test', 'Haemoglobin', 'Sodium', 'Potassium', 'Result', '128', '139', '4.1', 'Units', 'g/L', 'mmol/L', 'mmol/L'],
    },
    {
      name: 'a value set 0.7 em below its name: each value after its own name',
      runs: [['Sodium', '140'], ['Potassium', '4.1'], ['Chloride', '104'], ['Urea', '5.2'], ['Creatinine', '88']].flatMap(([n, v], i) => [at(n, 40, 700 - 12 * i), at(v, 160, 700 - 12 * i - 7)]),
      lines: ['Sodium', '140', 'Potassium', '4.1', 'Chloride', '104', 'Urea', '5.2', 'Creatinine', '88'],
    },
  ])('splits a line that is not one stream-order run, so the text is the old join with breaks: $name (AC35)', async ({ runs, lines }) => {
    doc.pages = [runs];
    expect((await extractFromPdf(new File([], 'o.pdf'))).pages).toEqual([{ type: 'text', content: `[Page 1/1]\n${lines.join('\n')}` }]);
    expect(lines.join(' ')).toBe(runs.map(r => r.str).join(' '));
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
