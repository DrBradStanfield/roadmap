// @vitest-environment jsdom
/**
 * US-12 AC33: the PDF reader (pdf.js and its inlined worker, most of the upload
 * bundle's bytes) loads only when a PDF is read. A photo read never loads it.
 * The mock's factory runs when the module is first imported, so `loads` counts
 * imports of the PDF module, through the same readPages call the upload makes.
 */
import { describe, expect, it, vi } from 'vitest';
import { readPages } from './lib/upload-pipeline';

const loads = vi.hoisted(() => ({ pdf: 0 }));
vi.mock('./lib/pdf-extract', () => {
  loads.pdf++;
  return { extractFromPdf: vi.fn(async () => ({ pages: [{ type: 'text', content: 'synthetic' }], truncated: false })) };
});
vi.mock('./lib/image-resize', async (original) => ({
  ...await original<typeof import('./lib/image-resize')>(),
  resizeImage: vi.fn(async () => 'c3ludGhldGlj'),
}));

describe('the upload bundle loads the PDF reader only for a PDF (US-12 AC33)', () => {
  it('a photo read never imports the PDF module; a PDF read does, once', async () => {
    await import('./upload-entry');
    const upload = window.HealthUpload!;
    expect(loads.pdf).toBe(0);

    const photo = new File(['synthetic'], 'scan.jpg', { type: 'image/jpeg' });
    expect(await readPages(upload, 'scan.jpg', photo)).toEqual({ pages: [{ type: 'image', content: 'c3ludGhldGlj', mimeType: 'image/jpeg' }], truncated: false });
    expect(loads.pdf).toBe(0);

    const pdf = new File(['synthetic'], 'labs.pdf', { type: 'application/pdf' });
    expect(await readPages(upload, 'labs.pdf', pdf)).toEqual({ pages: [{ type: 'text', content: 'synthetic' }], truncated: false });
    expect(await readPages(upload, 'labs2.pdf', pdf)).toEqual({ pages: [{ type: 'text', content: 'synthetic' }], truncated: false });
    expect(loads.pdf).toBe(1);
  });
});
