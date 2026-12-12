// @vitest-environment jsdom
/**
 * US-12 AC36: the upload fetches only the readers a pick needs, beside the quota check rather than after it. The
 * PDF reader for a PDF or a ZIP whose listing holds one, JSZip for a ZIP or a .docx; a photo needs neither. Nothing
 * is read or sent before the run may read and its readers are in hand, and a JSZip that will not load refuses the
 * run as the PDF reader does (US-12 AC33). The two loaders stand in for the chunks' dynamic imports. Synthetic files.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { UPLOAD_ENGINE } from '../testing/upload-engine';
import { UploadModal } from './UploadModal';
import { checkLabImportQuota, labImport } from '../lib/upload-api';
import { trackProductEvent } from '../lib/server-api';
import { Sentry } from '../lib/sentry';
import { REFUSED_TEXT } from '@roadmap/health-core/upload-text';
import { UPLOAD_LIMITS } from '@roadmap/health-core/upload-rules';
import type { HealthUploadAPI } from '../upload-entry';
import { uploadStub } from '../testing/upload-stub';

vi.mock('../lib/upload-bundle', () => import('../testing/upload-stub'));
vi.mock('../lib/upload-api', () => ({ checkLabImportQuota: vi.fn(), labImport: vi.fn() }));
vi.mock('../lib/roadmap-data', () => ({ recordFileSync: vi.fn(() => null), saveUpload: vi.fn(), uploadKnownIndex: vi.fn(() => new Map()), isLegacyUpload: vi.fn(() => false), getDocumentArchiveMode: vi.fn(() => 'cloud'), getLpaUnit: vi.fn(), setLpaUnit: vi.fn(), getEraseIdentity: vi.fn(() => ''), getShownErase: vi.fn(() => '') }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/archive-payloads', async (original) => ({ ...await original<typeof import('../lib/archive-payloads')>(), sha256Blob: vi.fn(async (b: Blob) => `sha256-${await b.text()}`) }));
vi.mock('../lib/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/build-flags', () => ({ SHOPIFY_SURFACE: true, LOCAL_FIRST: true }));

/** What a ZIP named `<members>.zip` holds: its name without `.zip`, split on `+` (`photo.jpg+labs.pdf.zip`). */
const members = (zip: File) => zip.name.slice(0, -'.zip'.length).split('+');
const extractFromPdf = vi.fn(async (f: File) => ({ pages: [{ type: 'text' as const, content: await f.text() }], truncated: false }));
const resizeImage = vi.fn(async () => 'c3ludGhldGlj');
const docxToText = vi.fn(async () => ({ text: 'synthetic letter', truncated: false, picturesOnly: false }));
const getZipEntries = vi.fn(async (zip: File) => members(zip).map((name) => ({ name, bytes: name.length, entry: { async: async () => new Blob([name]) } })));
const loadPdfReader = vi.fn<() => Promise<void>>();
const loadZipReader = vi.fn<() => Promise<void>>();
/** Every step in the order it ran: a loader asked for, the quota answered, a file read or sent. */
let order: string[];

beforeEach(() => {
  vi.clearAllMocks();
  order = [];
  vi.mocked(checkLabImportQuota).mockImplementation(async () => { order.push('quota'); return { allowed: true, remaining: 60 }; });
  vi.mocked(labImport).mockImplementation(() => { order.push('send'); return new Promise(() => {}); });
  loadPdfReader.mockImplementation(async () => { order.push('pdf reader'); });
  loadZipReader.mockImplementation(async () => { order.push('zip reader'); });
  uploadStub.api = {
    ...UPLOAD_ENGINE, extractFromPdf, resizeImage, docxToText, getZipEntries, loadPdfReader, loadZipReader,
    isPdf: (f: File) => f.name.endsWith('.pdf'), isImage: (f: File) => f.name.endsWith('.jpg'),
  } as unknown as HealthUploadAPI;
});
afterEach(() => { cleanup(); delete uploadStub.api; });

const TYPES: Record<string, string> = { jpg: 'image/jpeg', pdf: 'application/pdf', zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
const file = (name: string) => new File([name], name, { type: TYPES[name.slice(name.lastIndexOf('.') + 1)] });
function pick(...names: string[]) {
  render(<UploadModal open onOpen={() => {}} onClose={() => {}} onComplete={() => {}} unitSystem="si" />);
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: names.map(file) } });
}
const settle = () => new Promise((r) => setTimeout(r, 30));
const failed = () => vi.mocked(trackProductEvent).mock.calls.filter(([n]) => n === 'upload_extract_failed');

describe('a pick fetches only the readers it needs (US-12 AC36)', () => {
  it.each([
    ['a photo', ['scan.jpg'], 1, []],
    ['a PDF', ['labs.pdf'], 1, ['pdf reader']],
    ['a ZIP of photos', ['a.jpg+b.jpg.zip'], 2, ['zip reader']],
    ['a ZIP that holds a PDF', ['a.jpg+labs.pdf.zip'], 2, ['zip reader', 'pdf reader']],
    ['a .docx', ['letter.docx'], 1, ['zip reader']],
  ])('%s: these readers, then its files are sent', async (_, names, sends, readers) => {
    pick(...names);
    await waitFor(() => expect(labImport).toHaveBeenCalledTimes(sends));
    await settle();
    // Each reader asked for before the first send (a PDF's read asks again for the module the browser keeps).
    expect([...new Set(order.slice(0, order.indexOf('send')).filter((step) => step.endsWith('reader')))]).toEqual(readers);
    expect(failed()).toEqual([]);
  });
});

describe('the readers load beside the quota check, never after it (US-12 AC36)', () => {
  let answerQuota!: () => void;
  beforeEach(() => {
    vi.mocked(checkLabImportQuota).mockImplementation(() => new Promise((resolve) => {
      answerQuota = () => { order.push('quota'); resolve({ allowed: true, remaining: 60 }); };
    }));
  });

  it('a PDF: the reader is asked for while the quota check is still out; the file is read only after both', async () => {
    pick('labs.pdf');
    await waitFor(() => expect(loadPdfReader).toHaveBeenCalledOnce());
    await settle();
    expect(order).toEqual(['pdf reader']);
    expect(extractFromPdf).not.toHaveBeenCalled();
    answerQuota();
    await waitFor(() => expect(labImport).toHaveBeenCalledOnce());
    expect(order.filter((step) => step !== 'pdf reader')).toEqual(['quota', 'send']);
  });

  it('a ZIP that holds a PDF: JSZip before the quota answer; the ZIP is listed only after it, then the PDF reader, then the send', async () => {
    pick('labs.pdf.zip');
    await waitFor(() => expect(loadZipReader).toHaveBeenCalledOnce());
    await settle();
    expect(order).toEqual(['zip reader']);
    expect(getZipEntries).not.toHaveBeenCalled(); // a run the quota may refuse reads no ZIP into memory
    answerQuota();
    await waitFor(() => expect(labImport).toHaveBeenCalledOnce());
    expect(order.slice(0, 3)).toEqual(['zip reader', 'quota', 'pdf reader']);
    expect(getZipEntries).toHaveBeenCalledOnce();
  });

  it('a refused quota: a reader already fetched reads and sends nothing, and a reader that failed reports nothing', async () => {
    vi.mocked(checkLabImportQuota).mockResolvedValue({ allowed: false, reason: 'quota' } as Awaited<ReturnType<typeof checkLabImportQuota>>);
    loadPdfReader.mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
    pick('labs.pdf', 'a.jpg.zip');
    await waitFor(() => expect(document.body.textContent).toContain(REFUSED_TEXT.dailyLimit));
    await settle();
    expect(extractFromPdf).not.toHaveBeenCalled();
    expect(getZipEntries).not.toHaveBeenCalled(); // no ZIP read into memory for a refused run
    expect(labImport).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(failed()).toEqual([]);
  });
});

describe('a JSZip that will not load refuses the run as the PDF reader does (US-12 AC33, AC36)', () => {
  it.each([[['a.jpg+b.jpg.zip']], [['letter.docx']], [['scan.jpg', 'letter.docx']]])('%j: refused before anything is read or sent, reported once', async (names) => {
    loadZipReader.mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
    pick(...names);
    await waitFor(() => expect(document.body.textContent).toContain(REFUSED_TEXT.server));
    await settle();
    expect(resizeImage).not.toHaveBeenCalled();
    expect(docxToText).not.toHaveBeenCalled();
    expect(labImport).not.toHaveBeenCalled();
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(vi.mocked(Sentry.captureException).mock.calls[0][1]).toEqual({ tags: { feature: 'upload', uploadErrorCode: 'unknown' } });
    expect(failed()).toHaveLength(1);
  });
});

describe('ZIPs are listed in the state\'s listing slots, after the quota check (US-12 AC36)', () => {
  it('five ZIPs: never more than listsInFlight listings at once, and every member sent', async () => {
    let open = 0, most = 0;
    getZipEntries.mockImplementation(async (zip: File) => {
      most = Math.max(most, ++open);
      await settle();
      open--;
      return members(zip).map((name) => ({ name, bytes: name.length, entry: { async: async () => new Blob([name]) } }));
    });
    pick(...[1, 2, 3, 4, 5].map((n) => `p${n}.jpg.zip`));
    await waitFor(() => expect(labImport).toHaveBeenCalledTimes(5), { timeout: 3000 });
    expect(getZipEntries).toHaveBeenCalledTimes(5);
    expect(most).toBe(UPLOAD_LIMITS.web.listsInFlight);
  });
});

describe('one load of each reader per run (US-12 AC36)', () => {
  it('JSZip that fails at once: one load, one refusal, no ZIP listed', async () => {
    loadZipReader.mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
    pick('a.jpg+labs.pdf.zip', 'b.jpg.zip');
    await waitFor(() => expect(document.body.textContent).toContain(REFUSED_TEXT.server));
    await settle();
    expect(loadZipReader).toHaveBeenCalledOnce();
    expect(getZipEntries).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('.zip/'); // no member named
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(failed()).toHaveLength(1);
  });

  it('a PDF reader that fails while the quota check is out: one load, the run refused, no ZIP listed after it', async () => {
    let answerQuota!: () => void;
    vi.mocked(checkLabImportQuota).mockImplementation(() => new Promise((resolve) => { answerQuota = () => resolve({ allowed: true, remaining: 60 }); }));
    loadPdfReader.mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
    getZipEntries.mockImplementation(async (zip: File) => {
      await settle(); // the listing lands after the refusal
      return members(zip).map((name) => ({ name, bytes: name.length, entry: { async: async () => new Blob([name]) } }));
    });
    pick('labs.pdf', 'm1.pdf+m2.jpg.zip');
    await waitFor(() => expect(loadPdfReader).toHaveBeenCalledOnce());
    answerQuota();
    await waitFor(() => expect(document.body.textContent).toContain(REFUSED_TEXT.server));
    await settle(); await settle();
    expect(loadPdfReader).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toContain('.zip/'); // no member named
    expect(extractFromPdf).not.toHaveBeenCalled();
    expect(labImport).not.toHaveBeenCalled();
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(failed()).toHaveLength(1);
  });
});
