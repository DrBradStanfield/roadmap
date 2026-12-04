// @vitest-environment jsdom
/**
 * The upload code is its own bundle (upload-entry.ts). UploadModal adds its
 * script on first use and reads the code from window.HealthUpload once the
 * script has run. The other UploadModal tests set window.HealthUpload first, so
 * they never take this path. Synthetic: jsdom loads no script, so the test runs
 * its onload itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPLOAD_ENGINE } from '../testing/upload-engine';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { UploadModal } from './UploadModal';
import { checkLabImportQuota, labImport } from '../lib/upload-api';
import type { HealthUploadAPI } from '../upload-entry';
import { REFUSED_TEXT } from '@roadmap/health-core/upload-text';
import { trackProductEvent } from '../lib/server-api';
import { Sentry } from '../lib/sentry';

vi.mock('../lib/upload-api', () => ({ checkLabImportQuota: vi.fn(), labImport: vi.fn() }));
vi.mock('../lib/roadmap-data', () => ({ recordFileSync: vi.fn(() => null), saveUpload: vi.fn(), uploadKnownIndex: vi.fn(() => new Map()), isLegacyUpload: vi.fn(() => false), getDocumentArchiveMode: vi.fn(() => 'cloud'), bulkSaveMeasurements: vi.fn(), getLpaUnit: vi.fn(), setLpaUnit: vi.fn(), getEraseIdentity: vi.fn(() => ''), getShownErase: vi.fn(() => '') }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

const BUNDLE = 'https://cdn.example/health-upload.js';
const extractFromPdf = vi.fn();
let scripts: HTMLScriptElement[];

beforeEach(() => {
  vi.mocked(checkLabImportQuota).mockResolvedValue({ allowed: true, remaining: 60 });
  vi.mocked(labImport).mockReturnValue(new Promise(() => {}));
  extractFromPdf.mockResolvedValue({ pages: [{ type: 'text', content: 'synthetic' }], truncated: false });
  delete window.HealthUpload;
  const root = document.createElement('div');
  root.id = 'health-tool-root';
  root.dataset.uploadUrl = BUNDLE;
  document.body.appendChild(root);
  scripts = [];
  const append = document.head.appendChild.bind(document.head);
  vi.spyOn(document.head, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
    if (node instanceof HTMLScriptElement) { scripts.push(node); return node; }
    return append(node);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  document.getElementById('health-tool-root')?.remove();
  delete window.HealthUpload;
});

describe('UploadModal loads the upload bundle', () => {
  it('adds the bundle script once, then reads the code the bundle put on window.HealthUpload', async () => {
    render(<UploadModal open onOpen={() => {}} onClose={() => {}} onComplete={() => {}} unitSystem="si" />);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['synthetic'], 'test.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(scripts).toHaveLength(1));
    expect(scripts[0].src).toBe(BUNDLE);
    expect(scripts[0].type).toBe('module'); // US-12 AC33: an ES module, so its PDF chunk loads only for a PDF
    expect(extractFromPdf).not.toHaveBeenCalled();
    window.HealthUpload = { ...UPLOAD_ENGINE, extractFromPdf, loadPdfReader: async () => {}, isPdf: () => true, isZip: () => false, isImage: () => false } as unknown as HealthUploadAPI;
    scripts[0].onload!(new Event('load'));
    await waitFor(() => expect(extractFromPdf).toHaveBeenCalledOnce());
  });

  // US-12 AC33: the PDF reader is its own chunk, fetched when a pick holds a PDF.
  const pick = (name = 'test.pdf') => {
    render(<UploadModal open onOpen={() => {}} onClose={() => {}} onComplete={() => {}} unitSystem="si" />);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['synthetic'], name, { type: 'application/pdf' })] } });
  };
  const engine = (loadPdfReader: () => Promise<void>) => {
    window.HealthUpload = { ...UPLOAD_ENGINE, extractFromPdf, loadPdfReader, isPdf: () => true, isZip: () => false, isImage: () => false } as unknown as HealthUploadAPI;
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
