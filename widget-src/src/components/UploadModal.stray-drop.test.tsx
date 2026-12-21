// @vitest-environment jsdom
/**
 * US-12 AC4c: a file dragged onto the upload window but dropped outside the
 * drop zone (beside it, on the header, or on the review once a file is read)
 * is ignored. The browser's default for an uncancelled file drop opens the file
 * in the tab, which unloads the page and an unsaved review with it. jsdom does
 * not navigate, so each test reads whether the event's default was cancelled
 * (fireEvent returns false then), and that the stray drop picked nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPLOAD_ENGINE } from '../testing/upload-engine';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UploadModal } from './UploadModal';
import { checkLabImportQuota, labImport } from '../lib/upload-api';
import { uploadStub } from '../testing/upload-stub';

vi.mock('../lib/upload-bundle', () => import('../testing/upload-stub'));
vi.mock('../lib/upload-api', () => ({ checkLabImportQuota: vi.fn(), labImport: vi.fn() }));
vi.mock('../lib/roadmap-data', () => ({ recordFileSync: vi.fn(() => null), saveUpload: vi.fn(), uploadKnownIndex: vi.fn(() => new Map()), isLegacyUpload: vi.fn(() => false), getDocumentArchiveMode: vi.fn(() => 'cloud'), bulkSaveMeasurements: vi.fn(), getLpaUnit: vi.fn(), setLpaUnit: vi.fn(), getEraseIdentity: vi.fn(() => ''), getShownErase: vi.fn(() => '') }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/archive-payloads', async importOriginal => ({ ...await importOriginal<typeof import('../lib/archive-payloads')>(), sha256Blob: vi.fn(async () => '') }));
vi.mock('../lib/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/build-flags', () => ({ SHOPIFY_SURFACE: true, LOCAL_FIRST: true }));

type Import = Awaited<ReturnType<typeof labImport>>;
const withValues: Import = { result: { classification: 'lab_report', document: null, reportDate: '2024-06-01', values: [{ metric: 'ldl', valueSI: 3.9, displayValue: 3.9, displayUnit: 'mmol/L', confidence: 'high' }], additionalValues: [] } } as unknown as Import;
const pdf = (name: string) => new File(['x'], name, { type: 'application/pdf' });
/** A file dragged over and dropped on `target`: whether each event's default stood (true) or was cancelled (false). */
const dragAndDrop = (target: Element, file = pdf('second.pdf'), types = ['Files']) => {
  const dataTransfer = { files: types.includes('Files') ? [file] : [], items: [], types, getData: () => 'Synthetic title' };
  return [fireEvent.dragOver(target, { dataTransfer }), fireEvent.drop(target, { dataTransfer })];
};
const at = (selector: string) => document.querySelector(selector)!;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(checkLabImportQuota).mockResolvedValue({ allowed: true, remaining: 60 });
  vi.mocked(labImport).mockResolvedValue(withValues);
  Object.assign(uploadStub, { api: { ...UPLOAD_ENGINE,
    extractFromPdf: vi.fn(async (f: File) => ({ pages: [{ type: 'text', content: f.name }], truncated: false })),
    isPdf: (f: File) => f.name.endsWith('.pdf'), isZip: () => false, isImage: () => false,
    resizeImage: vi.fn(), docxToText: vi.fn(),
  } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const open = () => render(<UploadModal open onOpen={() => {}} onClose={() => {}} unitSystem="si" onComplete={() => {}} />);

describe('US-12 AC4c: a file dropped on the upload window outside the drop zone is ignored', () => {
  it.each([
    ['the header', '.upload-modal-header'],
    ['the backdrop', '.upload-modal-backdrop'],
    ['the box around the drop zone', '.upload-select'],
  ])('while picking, a drop on %s is cancelled and reads nothing', async (_, selector) => {
    open();
    expect(dragAndDrop(at(selector))).toEqual([false, false]);
    await new Promise((r) => setTimeout(r, 20));
    expect(labImport).not.toHaveBeenCalled();
    expect(at('.upload-dropzone')).toBeTruthy();
  });

  it('a text drag keeps its default (a text field still takes it); a file drag on the same spot is cancelled', () => {
    open();
    expect(dragAndDrop(at('.upload-modal-header'), undefined, ['text/plain'])).toEqual([true, true]);
    expect(dragAndDrop(at('.upload-modal-header'))).toEqual([false, false]);
  });

  it('control: a drop on the drop zone is cancelled and reads the file', async () => {
    open();
    expect(dragAndDrop(at('.upload-dropzone'), pdf('labs.pdf'))).toEqual([false, false]);
    await waitFor(() => expect(labImport).toHaveBeenCalledTimes(1));
  });

  it('on the review of a read file, a drop is cancelled, reads nothing more, and the review stays', async () => {
    open();
    fireEvent.change(at('input[type=file]'), { target: { files: [pdf('labs.pdf')] } });
    await waitFor(() => expect(labImport).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('.upload-dropzone')).toBeNull());
    const review = at('.upload-modal-body').innerHTML;
    expect(dragAndDrop(at('.upload-modal-body'))).toEqual([false, false]);
    await new Promise((r) => setTimeout(r, 20));
    expect(labImport).toHaveBeenCalledTimes(1);
    expect(at('.upload-modal-body').innerHTML).toBe(review);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
