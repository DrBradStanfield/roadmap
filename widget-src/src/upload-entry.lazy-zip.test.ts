// @vitest-environment jsdom
/**
 * US-12 AC36: JSZip is its own lazy chunk of the upload code (lib/jszip.ts, through lib/zip-reader.ts). The upload
 * code loads without it; a photo or PDF read never imports it; a ZIP listing or a .docx read does, once. Listing a
 * ZIP of photos imports no PDF reader. Each mock's factory runs when its module is first imported, so `loads`
 * counts the dynamic imports. Synthetic files.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { readPages } from './lib/upload-pipeline';

const loads = { zip: 0, pdf: 0 };
// Registered afresh for each test: a fresh page has loaded neither.
beforeEach(() => {
  vi.resetModules();
  Object.assign(loads, { zip: 0, pdf: 0 });
  vi.doMock('./lib/jszip', async (original) => {
    loads.zip++;
    return original();
  });
  vi.doMock('./lib/pdf-extract', () => {
    loads.pdf++;
    return { extractFromPdf: vi.fn(async () => ({ pages: [{ type: 'text', content: 'synthetic' }], truncated: false })) };
  });
});
vi.mock('./lib/image-resize', async (original) => ({
  ...await original<typeof import('./lib/image-resize')>(),
  resizeImage: vi.fn(async () => 'c3ludGhldGlj'),
}));

async function zipOf(files: Record<string, string>, name: string, type: string): Promise<File> {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(files)) zip.file(path, text);
  return new File([await zip.generateAsync({ type: 'blob' })], name, { type });
}

describe('the upload code loads JSZip only for a ZIP or a .docx (US-12 AC36)', () => {
  it('a photo and a PDF never import it; a ZIP of photos imports it and no PDF reader; a .docx after reuses it', async () => {
    const upload = await import('./upload-entry');
    expect(loads).toEqual({ zip: 0, pdf: 0 });

    await readPages(upload, 'scan.jpg', new File(['synthetic'], 'scan.jpg', { type: 'image/jpeg' }));
    await readPages(upload, 'labs.pdf', new File(['synthetic'], 'labs.pdf', { type: 'application/pdf' }));
    expect(loads).toEqual({ zip: 0, pdf: 1 });

    const photos = await zipOf({ 'a.jpg': 'synthetic', 'b.jpg': 'synthetic' }, 'photos.zip', 'application/zip');
    expect((await upload.getZipEntries(photos)).map((e) => e.name)).toEqual(['a.jpg', 'b.jpg']);
    expect(loads).toEqual({ zip: 1, pdf: 1 });

    const docx = await zipOf({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>synthetic</w:t></w:r></w:p></w:body></w:document>' }, 'letter.docx', '');
    expect((await upload.docxToText(await docx.arrayBuffer())).text).toContain('synthetic');
    await upload.loadZipReader();
    expect(loads).toEqual({ zip: 1, pdf: 1 });
  });

  it('a ZIP of photos, listed, imports no PDF reader', async () => {
    const before = loads.pdf;
    const upload = await import('./upload-entry');
    await upload.getZipEntries(await zipOf({ 'a.jpg': 'synthetic' }, 'one.zip', 'application/zip'));
    expect(loads.pdf).toBe(before);
  });
});
