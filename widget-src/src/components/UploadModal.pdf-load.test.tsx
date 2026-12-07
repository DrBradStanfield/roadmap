// @vitest-environment jsdom
/**
 * US-12 AC33: the PDF reader is its own lazy chunk of the upload code, fetched before any file is read for a pick
 * that holds a PDF; one that will not load refuses the run as a failed upload always has. The upload code itself
 * is a lazy chunk of the tool (lib/upload-loader.ts, US-12 AC34; HealthTool.upload-load.test.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPLOAD_ENGINE } from '../testing/upload-engine';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { UploadModal } from './UploadModal';
import { checkLabImportQuota, labImport } from '../lib/upload-api';
import { REFUSED_TEXT } from '@roadmap/health-core/upload-text';
import { trackProductEvent } from '../lib/server-api';
import { Sentry } from '../lib/sentry';
import { uploadStub } from '../testing/upload-stub';

vi.mock('../lib/upload-bundle', () => import('../testing/upload-stub'));
vi.mock('../lib/upload-api', () => ({ checkLabImportQuota: vi.fn(), labImport: vi.fn() }));
vi.mock('../lib/roadmap-data', () => ({ recordFileSync: vi.fn(() => null), saveUpload: vi.fn(), uploadKnownIndex: vi.fn(() => new Map()), isLegacyUpload: vi.fn(() => false), getDocumentArchiveMode: vi.fn(() => 'cloud'), bulkSaveMeasurements: vi.fn(), getLpaUnit: vi.fn(), setLpaUnit: vi.fn(), getEraseIdentity: vi.fn(() => ''), getShownErase: vi.fn(() => '') }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

const extractFromPdf = vi.fn();

beforeEach(() => {
  vi.mocked(checkLabImportQuota).mockResolvedValue({ allowed: true, remaining: 60 });
  vi.mocked(labImport).mockReturnValue(new Promise(() => {}));
  extractFromPdf.mockResolvedValue({ pages: [{ type: 'text', content: 'synthetic' }], truncated: false });
  delete uploadStub.api;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  delete uploadStub.api;
});

describe('UploadModal loads the PDF reader', () => {
  // US-12 AC33: the PDF reader is its own chunk, fetched when a pick holds a PDF.
  const pick = (name = 'test.pdf') => {
    render(<UploadModal open onOpen={() => {}} onClose={() => {}} onComplete={() => {}} unitSystem="si" />);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['synthetic'], name, { type: 'application/pdf' })] } });
  };
  const engine = (loadPdfReader: () => Promise<void>) => {
    uploadStub.api = { ...UPLOAD_ENGINE, extractFromPdf, loadPdfReader, isPdf: () => true, isZip: () => false, isImage: () => false };
  };

  it('fetches the PDF reader before the file is read, so its time limit never counts the fetch (US-12 AC33)', async () => {
    let fetched!: () => void;
    const reader = new Promise<void>((resolve) => { fetched = resolve; }); // one module, as the browser keeps it
    const loadPdfReader = vi.fn(() => reader);
    engine(loadPdfReader);
    pick();
    await waitFor(() => expect(loadPdfReader).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(extractFromPdf).not.toHaveBeenCalled();
    fetched();
    await waitFor(() => expect(extractFromPdf).toHaveBeenCalledOnce());
  });

  it('a PDF reader that will not load refuses the run as a bundle that will not load does: its words, Sentry, the event (US-12 AC33)', async () => {
    engine(vi.fn(() => Promise.reject(new Error('Failed to fetch dynamically imported module'))));
    pick();
    await waitFor(() => expect(document.body.textContent).toContain(REFUSED_TEXT.server));
    expect(extractFromPdf).not.toHaveBeenCalled();
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(vi.mocked(Sentry.captureException).mock.calls[0][1]).toEqual({ tags: { feature: 'upload', uploadErrorCode: 'unknown' } });
    expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'upload_extract_failed')).toHaveLength(1);
  });
});
