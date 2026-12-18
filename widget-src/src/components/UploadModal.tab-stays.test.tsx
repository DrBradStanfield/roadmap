// @vitest-environment jsdom
/**
 * US-12 AC4b: while the upload window shows, Tab and Shift+Tab stay inside it. Tab on its last control goes round
 * to its first (Close), Shift+Tab on its first control or on its title goes round to its last; in between the
 * browser moves the focus as usual. jsdom moves no focus on Tab, so each row presses the key on a control and reads
 * whether the page's default move was stopped and where the focus went. Synthetic: no file is read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UPLOAD_ENGINE } from '../testing/upload-engine';
import { UploadModal, type UploadOpen } from './UploadModal';
import { getDocumentArchiveMode, saveUpload } from '../lib/roadmap-data';
import { checkLabImportQuota, labImport } from '../lib/upload-api';
import { findReviewValue } from '../testing/import-review';
import { uploadStub } from '../testing/upload-stub';

vi.mock('../lib/upload-bundle', () => import('../testing/upload-stub'));
vi.mock('../lib/upload-api', () => ({ checkLabImportQuota: vi.fn(), labImport: vi.fn() }));
vi.mock('../lib/roadmap-data', () => ({ recordFileSync: vi.fn(() => null), saveUpload: vi.fn(), uploadKnownIndex: vi.fn(() => new Map()), isLegacyUpload: vi.fn(() => false), getDocumentArchiveMode: vi.fn(() => 'cloud'), bulkSaveMeasurements: vi.fn(), getLpaUnit: vi.fn(), setLpaUnit: vi.fn(), getEraseIdentity: vi.fn(() => ''), getShownErase: vi.fn(() => '') }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/archive-payloads', async importOriginal => ({ ...await importOriginal<typeof import('../lib/archive-payloads')>(), sha256Blob: vi.fn(async () => '') }));
vi.mock('../lib/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

/** The page behind the window: the button that opens it, and another control. */
function Page() {
  const [open, setOpen] = useState<UploadOpen>(false);
  return <>
    <button type="button" onClick={e => setOpen({ opener: e.currentTarget })}>Upload lab results</button>
    <button type="button">Somewhere else</button>
    <UploadModal open={!!open} opener={open ? open.opener : null} onOpen={() => setOpen({ opener: null })} onClose={() => setOpen(false)} onComplete={() => {}} unitSystem="si" />
  </>;
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const close = () => button('Close');
const dropZone = () => button(/^Drop health records here/);
const title = () => screen.getByRole('heading', { name: 'Upload Health Records' });
function openWindow() {
  render(<Page />);
  fireEvent.click(button('Upload lab results'));
  expect(document.activeElement).toBe(title());
}

/** Presses Tab (or Shift+Tab) on `on`, which holds the focus; true when the page's own move was stopped. */
function tab(on: HTMLElement, shift = false): boolean {
  on.focus();
  return !fireEvent.keyDown(on, { key: 'Tab', shiftKey: shift });
}

beforeEach(() => { vi.mocked(getDocumentArchiveMode).mockReturnValue('cloud'); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); delete uploadStub.api; });

describe('US-12 AC4b: Tab stays inside the upload window', () => {
  it('Tab on the last control, the drop zone, goes round to Close, not to the page behind (the hidden file input is skipped)', () => {
    openWindow();
    expect(tab(dropZone())).toBe(true);
    expect(document.activeElement).toBe(close());
  });

  it('Shift+Tab on Close, the first control, goes round to the drop zone', () => {
    openWindow();
    expect(tab(close(), true)).toBe(true);
    expect(document.activeElement).toBe(dropZone());
  });

  it('Shift+Tab on the title, where the focus starts, goes to the last control', () => {
    openWindow();
    expect(tab(title(), true)).toBe(true);
    expect(document.activeElement).toBe(dropZone());
  });

  it.each([
    ['Tab on Close', () => close(), false],
    ['Shift+Tab on the drop zone', () => dropZone(), true],
    ['Tab on the title', () => title(), false],
  ])('%s, inside the window, is left to the browser', (_, on, shift) => {
    openWindow();
    expect(tab(on(), shift)).toBe(false);
    expect(document.activeElement).toBe(on()); // jsdom does not move it; a browser moves it to the next control inside
  });

  it('the connect-first panel: Tab on its last button goes round to Close', () => {
    vi.mocked(getDocumentArchiveMode).mockReturnValue('device-only');
    openWindow();
    expect(tab(button('Continue without keeping the files ›'))).toBe(true);
    expect(document.activeElement).toBe(close());
  });

  it.each([
    ['Tab goes to Close', false, () => close()],
    ['Shift+Tab goes to the last control', true, () => dropZone()],
  ])('a button that removed itself left the focus on the page: %s', (_, shift, to) => {
    vi.mocked(getDocumentArchiveMode).mockReturnValue('device-only');
    openWindow();
    const skip = button('Continue without keeping the files ›');
    skip.focus();
    fireEvent.click(skip); // the panel leaves, and its button with it
    expect(document.activeElement).toBe(document.body);
    expect(fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: shift })).toBe(false);
    expect(document.activeElement).toBe(to());
  });

  it.each([false, true])('a focus outside the window (shift %s) is left alone: on the page, or in a dialog opened over it', (shift) => {
    openWindow();
    const over = document.body.appendChild(document.createElement('button')); // after the window, as a dialog opened over it is
    for (const el of [button('Somewhere else'), over]) {
      expect(tab(el, shift)).toBe(false);
      expect(document.activeElement).toBe(el);
    }
    over.remove();
  });

  it('a hidden window keeps nothing, and opened again it keeps Tab again', () => {
    openWindow();
    fireEvent.click(close());
    expect(tab(button('Upload lab results'))).toBe(false);
    expect(tab(button('Somewhere else'), true)).toBe(false);
    fireEvent.click(button('Upload lab results'));
    expect(tab(dropZone())).toBe(true);
    expect(document.activeElement).toBe(close());
  });

  it('a control a stylesheet hides (the browser says it is not shown) is skipped', () => {
    openWindow();
    const zone = dropZone();
    // jsdom has no checkVisibility and applies no stylesheet; this one says the drop zone is not shown.
    Object.defineProperty(Element.prototype, 'checkVisibility', { configurable: true, value(this: Element) { return this !== zone; } });
    try {
      expect(tab(close())).toBe(true); // Close is now the last control shown
      expect(document.activeElement).toBe(close());
    } finally {
      delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility;
    }
  });
});

describe('US-12 AC4b: the review screen', () => {
  const extraction = { result: { classification: 'lab_report', document: null, reportDate: '2024-06-01', values: [{ metric: 'ldl', valueSI: 3.9, displayValue: 3.9, displayUnit: 'mmol/L', confidence: 'high' }], additionalValues: [] } };
  async function review() {
    vi.mocked(checkLabImportQuota).mockResolvedValue({ allowed: true, remaining: 60 } as never);
    vi.mocked(labImport).mockResolvedValue(extraction as never);
    Object.assign(uploadStub, { api: { ...UPLOAD_ENGINE, extractFromPdf: async () => ({ pages: [{ type: 'text', content: 'synthetic' }], truncated: false }), isPdf: () => true, isZip: () => false, isImage: () => false } });
    openWindow();
    await act(async () => { fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['synthetic'], 'synthetic.pdf', { type: 'application/pdf' })] } }); });
    await findReviewValue('3.9');
  }
  const cancel = () => document.querySelector<HTMLButtonElement>('.upload-list-actions .review-cancel-btn')!;

  it('Tab on the review\'s Cancel, its last control, goes round to Close; Shift+Tab on Close comes back to it', async () => {
    await review();
    expect(tab(cancel())).toBe(true);
    expect(document.activeElement).toBe(close());
    expect(tab(close(), true)).toBe(true);
    expect(document.activeElement).toBe(cancel());
  });

  it('while it saves, Save and Cancel are disabled: Shift+Tab on Close goes to the last control that is not', async () => {
    vi.mocked(saveUpload).mockReturnValue(new Promise(() => {}) as never); // the save is still running
    await review();
    fireEvent.click(button(/^Save /));
    await vi.waitFor(() => expect(cancel().disabled).toBe(true));
    expect(tab(close(), true)).toBe(true);
    const last = document.activeElement as HTMLElement;
    expect(last).not.toBe(close());
    expect((last as HTMLButtonElement).disabled ?? false).toBe(false);
    expect(document.querySelector('.upload-modal')!.contains(last)).toBe(true);
    expect(tab(last)).toBe(true);
    expect(document.activeElement).toBe(close());
  });
});
