// @vitest-environment jsdom
/**
 * US-52 AC24: the page-text threshold the website's PDF read uses is health-core's
 * (UPLOAD_LIMITS.web.textPageThreshold), the number the engine sends the phone. The read is
 * unchanged: a page whose runs, joined by spaces, hold more than 50 characters goes as text;
 * one with 50 or fewer is rendered as a scan.
 *
 * pdf.js is faked: one page with the runs given, a page box and a render; the canvas is jsdom's.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPS } from 'pdfjs-dist';
import { labImportRequestSchema } from '@roadmap/health-core/validation';
import { pagesToContentBlocks } from '@roadmap/health-core/lab-extraction';
import { UPLOAD_LIMITS } from '@roadmap/health-core/upload-rules';

const doc = vi.hoisted(() => ({ drawFails: false, size: 0, count: 1, runs: [] as Array<{ str: string }> }));
vi.mock('pdfjs-dist', async importOriginal => ({
  ...await importOriginal<typeof import('pdfjs-dist')>(),
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      get numPages() { return doc.count; },
      getPage: async () => ({
        view: [0, 0, 612, 792],
        getOperatorList: async () => doc.size < 0 ? Promise.reject(new Error('measurement failed')) : ({
          fnArray: [OPS.transform, OPS.paintImageXObject],
          argsArray: [[doc.size, 0, 0, doc.size, 0, 0], ['img', 2000, 2000]],
        }),
        getTextContent: async () => ({ items: doc.runs }),
        getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
        render: () => ({ promise: doc.drawFails ? Promise.reject(new Error('out of memory')) : Promise.resolve() }),
        cleanup: () => {},
      }),
    }),
    destroy: async () => {},
  }),
}));
const { extractFromPdf } = await import('./pdf-extract');
const { PDF_READ_RULES } = await import('./pdf-read-rules');

beforeEach(() => {
  doc.drawFails = false;
  doc.size = 0;
  doc.count = 1;
});

const proto = HTMLCanvasElement.prototype;
const original = { getContext: proto.getContext, toDataURL: proto.toDataURL };
beforeAll(() => {
  proto.getContext = (() => ({})) as unknown as typeof proto.getContext;
  proto.toDataURL = () => 'data:image/jpeg;base64,U3ludGhldGlj';
});
afterAll(() => Object.assign(proto, original));

/** The page's type when its runs, joined by spaces, hold `chars` characters (no layout positions: the joined text goes). */
async function pageType(chars: number): Promise<string> {
  doc.runs = [{ str: 'x'.repeat(chars - 2) }, { str: 'y' }];
  const { pages } = await extractFromPdf(new File([], 'r.pdf'), PDF_READ_RULES);
  return pages[0].type;
}

describe('US-52 AC24: the website reads its PDF text threshold from health-core', () => {
  it('takes health-core\'s threshold, 50, the number the engine sends the phone', () => {
    expect(PDF_READ_RULES.textThreshold).toBe(UPLOAD_LIMITS.web.textPageThreshold);
    expect(UPLOAD_LIMITS.web.textPageThreshold).toBe(50);
    expect(UPLOAD_LIMITS.phone.textPageThreshold).toBe(50);
  });

  it('reads a page of 51 joined characters as text and one of 50 as a scan, as before', async () => {
    expect(await pageType(51)).toBe('text');
    expect(await pageType(50)).toBe('image');
  });
});

it.each([
  [600, ['text', 'text', 'image']],
  [60, ['text']],
] as const)('US-12: a typed header above a raster drawn %i points wide', async (size, types) => {
  doc.size = size;
  doc.runs = [{ str: 'x'.repeat(84) }];
  const result = await extractFromPdf(new File([], 'r.pdf'), PDF_READ_RULES);
  expect(result.pages.map(page => page.type)).toEqual(types);
  expect(result.truncated).toBe(false);
  const request = labImportRequestSchema.parse(result);
  expect(pagesToContentBlocks(request.pages).map(block => block.type)).toEqual(types);
});

it('US-12: each mixed page takes one source page and one picture, flagged truncated past the cap', async () => {
  doc.size = 600;
  doc.runs = [{ str: 'x'.repeat(84) }];
  const limit = PDF_READ_RULES.maxPages;
  doc.count = limit + 1;
  const result = await extractFromPdf(new File([], 'r.pdf'), PDF_READ_RULES);
  expect(result.truncated).toBe(true);
  expect(result.pages.map(page => page.type)).toEqual(Array(limit).fill(['text', 'text', 'image']).flat());
  expect(result.pages[3 * limit - 3].content).toContain(`[Page ${limit}/${doc.count}]`);
  const blocks = pagesToContentBlocks(labImportRequestSchema.parse(result).pages);
  expect(blocks).toHaveLength(3 * limit);
  for (let i = 0; i < blocks.length; i += 3) {
    expect(blocks[i + 1]).toEqual({
      type: 'text', text: 'The picture shows the same page as the text above. Return each result once.',
    });
    expect(blocks[i + 2].type).toBe('image');
  }
});

it('US-12 AC35: a failed picture measurement keeps the labelled text', async () => {
  doc.size = -1;
  const str = 'x'.repeat(84);
  doc.runs = [{ str }];
  expect(await extractFromPdf(new File([], 'r.pdf'), PDF_READ_RULES)).toEqual({
    pages: [{ type: 'text', content: '[Page 1/1]\n' + str }], truncated: false,
  });
});

it('US-12 AC35: when the picture cannot be drawn, a page with text keeps its text and a scan still fails', async () => {
  doc.drawFails = true;
  doc.size = 600;
  const str = 'x'.repeat(84);
  doc.runs = [{ str }];
  expect(await extractFromPdf(new File([], 'r.pdf'), PDF_READ_RULES)).toEqual({
    pages: [{ type: 'text', content: '[Page 1/1]\n' + str }], truncated: false,
  });
  doc.runs = [{ str: 'x' }];
  await expect(extractFromPdf(new File([], 'r.pdf'), PDF_READ_RULES)).rejects.toThrow('out of memory');
});
