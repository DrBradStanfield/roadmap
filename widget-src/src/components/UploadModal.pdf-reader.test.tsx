// @vitest-environment jsdom
/**
 * US-12 AC33: the PDF reader is its own chunk. A run decides whether it needs it before anything is read or sent:
 * a pick that holds a PDF, or a ZIP whose listing holds one (US-12 AC36), fetches it first, and one that will not
 * load refuses the run then, never after a send. A photo-only pick never asks for it. A Stop while it loads is the
 * person's choice: a late answer, a load or a failure, changes nothing. Synthetic files only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UPLOAD_ENGINE } from '../testing/upload-engine';
import { UploadModal } from './UploadModal';
import { checkLabImportQuota, labImport } from '../lib/upload-api';
import { trackProductEvent } from '../lib/server-api';
import { Sentry } from '../lib/sentry';
import { REFUSED_TEXT } from '@roadmap/health-core/upload-text';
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

const extractFromPdf = vi.fn(async (f: File) => ({ pages: [{ type: 'text' as const, content: await f.text() }], truncated: false }));
const resizeImage = vi.fn(async () => 'c3ludGhldGlj');
const getZipEntries = vi.fn(async () => ['photo.jpg', 'labs.pdf'].map((name) => ({ name, bytes: name.length, entry: { async: async () => new Blob([name]) } })));
let loadPdfReader: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(checkLabImportQuota).mockResolvedValue({ allowed: true, remaining: 60 });
  vi.mocked(labImport).mockReturnValue(new Promise(() => {}));
  loadPdfReader = vi.fn(async () => {});
  uploadStub.api = {
    ...UPLOAD_ENGINE, extractFromPdf, resizeImage, getZipEntries, loadPdfReader: () => loadPdfReader(),
    isPdf: (f: File) => f.name.endsWith('.pdf'), isImage: (f: File) => f.name.endsWith('.jpg'),
  } as unknown as HealthUploadAPI;
});
afterEach(() => { cleanup(); delete uploadStub.api; });

const file = (name: string) => new File([name], name, { type: name.endsWith('.zip') ? 'application/zip' : '' });
function pick(...names: string[]) {
  render(<UploadModal open onOpen={() => {}} onClose={() => {}} onComplete={() => {}} unitSystem="si" />);
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: names.map(file) } });
}
const settle = () => new Promise((r) => setTimeout(r, 30));
const failed = () => vi.mocked(trackProductEvent).mock.calls.filter(([n]) => n === 'upload_extract_failed');

describe('a run needs the PDF reader decided before any read or send (US-12 AC33)', () => {
  it.each([[['scans.zip']], [['photo.jpg', 'scans.zip']]])('%j with a reader that will not load: refused before anything is read or sent', async (names) => {
    loadPdfReader.mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
    pick(...names);
    await waitFor(() => expect(document.body.textContent).toContain(REFUSED_TEXT.server));
    await settle();
    // The ZIP is listed on the device to see that it holds a PDF (US-12 AC36); none of its members is read.
    expect(getZipEntries).toHaveBeenCalledOnce();
    expect(resizeImage).not.toHaveBeenCalled();
    expect(labImport).not.toHaveBeenCalled();
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(failed()).toHaveLength(1);
  });

  it('a ZIP of a photo and a PDF, with a reader that loads: both members are read and sent', async () => {
    pick('scans.zip');
    await waitFor(() => expect(labImport).toHaveBeenCalledTimes(2));
    expect(loadPdfReader).toHaveBeenCalled();
    expect(resizeImage).toHaveBeenCalledOnce();
    expect(extractFromPdf).toHaveBeenCalledOnce();
    expect(failed()).toEqual([]);
  });

  it('a .docx the browser labels a ZIP never asks for the PDF reader', async () => {
    const docxToText = vi.fn(async () => ({ text: 'synthetic letter', truncated: false, picturesOnly: false }));
    Object.assign(uploadStub.api!, { docxToText });
    render(<UploadModal open onOpen={() => {}} onClose={() => {}} onComplete={() => {}} unitSystem="si" />);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['synthetic'], 'letter.docx', { type: 'application/zip' })] } });
    await waitFor(() => expect(labImport).toHaveBeenCalledOnce());
    expect(docxToText).toHaveBeenCalledOnce();
    expect(loadPdfReader).not.toHaveBeenCalled();
  });

  it('a photo-only pick never asks for the PDF reader', async () => {
    pick('photo.jpg');
    await waitFor(() => expect(labImport).toHaveBeenCalledOnce());
    expect(resizeImage).toHaveBeenCalledOnce();
    expect(loadPdfReader).not.toHaveBeenCalled();
  });
});

describe('a Stop while the PDF reader loads (US-12 AC28, AC33)', () => {
  let answer!: { load: () => void; fail: (err: Error) => void };
  beforeEach(() => {
    loadPdfReader.mockImplementation(() => new Promise<void>((load, fail) => { answer = { load, fail }; }));
  });
  async function stopWhileLoading() {
    pick('labs.pdf');
    await waitFor(() => expect(loadPdfReader).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
  }

  it('a reader that loads after it reads nothing and sends nothing', async () => {
    await stopWhileLoading();
    answer.load();
    await settle();
    expect(extractFromPdf).not.toHaveBeenCalled();
    expect(labImport).not.toHaveBeenCalled();
  });

  it('a reader that fails after it does not turn the stopped run into a failure, and reports nothing', async () => {
    await stopWhileLoading();
    answer.fail(new Error('Failed to fetch dynamically imported module'));
    await settle();
    expect(document.body.textContent).not.toContain(REFUSED_TEXT.server);
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(failed()).toEqual([]);
  });
});
