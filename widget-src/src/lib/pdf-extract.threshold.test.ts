// @vitest-environment jsdom
/**
 * US-52 AC24: the page-text threshold the website's PDF read uses is health-core's
 * (UPLOAD_LIMITS.web.textPageThreshold), the number the engine sends the phone. The read is
 * unchanged: a page whose runs, joined by spaces, hold more than 50 characters goes as text;
 * one with 50 or fewer is rendered as a scan.
 *
 * pdf.js is faked: one page with the runs given, a page box and a render; the canvas is jsdom's.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { UPLOAD_LIMITS } from '@roadmap/health-core/upload-rules';

const doc = vi.hoisted(() => ({ runs: [] as Array<{ str: string }> }));
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 1,
      getPage: async () => ({
        getTextContent: async () => ({ items: doc.runs }),
        getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
        render: () => ({ promise: Promise.resolve() }),
        cleanup: () => {},
      }),
    }),
    destroy: async () => {},
  }),
}));
const { extractFromPdf } = await import('./pdf-extract');
const { PDF_READ_RULES } = await import('./pdf-read-rules');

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
