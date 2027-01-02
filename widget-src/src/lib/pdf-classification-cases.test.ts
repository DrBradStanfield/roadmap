import { afterEach, it, vi } from 'vitest';
import { extractFromPdf } from './pdf-extract';
import { PDF_READ_RULES } from './pdf-read-rules';
import { checkTable } from './case-table.test-helpers';

// Supply the extracted strings directly. Only the production reader chooses the page type.
const pages = vi.hoisted(() => [
  { name: 'below', text: 'a'.repeat(49) },
  { name: 'at threshold', text: 'a'.repeat(50) },
  { name: 'above', text: 'a'.repeat(51) },
  { name: 'pairs at threshold', text: '😀'.repeat(25) },
  { name: 'difference 1 (26 pairs)', text: '😀'.repeat(26), phone: 'image' },
  { name: 'difference 2 (26 accented letters)', text: 'e\u0301'.repeat(26), phone: 'image' },
  { name: '51 pairs', text: '😀'.repeat(51) },
]);
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    destroy() {},
    promise: Promise.resolve({
      numPages: pages.length,
      getPage: (i: number) => ({
        view: [0, 0, 1, 1],
        getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
        getTextContent: () => ({ items: [{ str: pages[i - 1].text }] }),
        getViewport: () => ({ width: 1, height: 1 }),
        render: () => ({ promise: Promise.resolve() }),
        cleanup() {},
      }),
    }),
  }),
}));
afterEach(() => vi.unstubAllGlobals());

it('US-52 AC25 classifies the same extracted text on each client', async () => {
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({}), toDataURL: () => 'data:,AA==' }) });
  const result = await extractFromPdf(new File([], 'test.pdf'), PDF_READ_RULES);
  await checkTable('pdf-classification', 'PDFClassification', pages.map(({ name, text, phone }, i) => ({
    name, text, threshold: PDF_READ_RULES.textThreshold, expected: result.pages[i].type, phone,
  })));
});
