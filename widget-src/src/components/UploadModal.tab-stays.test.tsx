// @vitest-environment jsdom
/**
 * US-12 AC4b: while the upload window shows, Tab and Shift+Tab stay inside it. An empty stop just after the window
 * sends the focus to its first control (Close), and one just before it to its last; in between, and anywhere else,
 * the browser moves the focus as usual. jsdom moves no focus on Tab, so each row focuses a stop as a browser's Tab
 * past an end does, and reads where the focus goes (the Playwright probe in the fix folder presses real keys in
 * Chromium and WebKit). Synthetic: no file is read.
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

/** The stop just before the window and the one just after it (none while it is hidden). */
const before = () => document.querySelector('.upload-modal')!.previousElementSibling as HTMLElement | null;
const after = () => document.querySelector('.upload-modal')!.nextElementSibling as HTMLElement | null;

/** Presses Tab (or Shift+Tab) on what holds the focus; true when the page's own move was stopped. */
function pressTab(on: Element, shift = false): boolean {
  return !fireEvent.keyDown(on, { key: 'Tab', shiftKey: shift });
}

beforeEach(() => { vi.mocked(getDocumentArchiveMode).mockReturnValue('cloud'); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); delete uploadStub.api; });

describe('US-12 AC4b: Tab stays inside the upload window', () => {
  it('the window has an empty Tab stop just before it and just after it', () => {
    openWindow();
    for (const end of [before()!, after()!]) {
      expect(end.tabIndex).toBe(0);
      expect(end.textContent).toBe('');
      expect(end.parentElement).toBe(document.querySelector('.upload-modal')!.parentElement);
    }
  });

  it('the stop after the window (Tab past its last control, the drop zone) sends the focus to Close', () => {
    openWindow();
    after()!.focus();
    expect(document.activeElement).toBe(close());
  });

  it('the stop before the window (Shift+Tab past Close, or from the title) sends the focus to the drop zone, its last control (the hidden file input after it is skipped)', () => {
    openWindow();
    before()!.focus();
    expect(document.activeElement).toBe(dropZone());
  });

  it.each([
    ['Tab on Close', () => close(), false],
    ['Shift+Tab on the drop zone', () => dropZone(), true],
    ['Tab on the title', () => title(), false],
    ['Tab on the page body (a button that removed itself, or a click on text)', () => document.body, false],
    ['Shift+Tab on the page body', () => document.body, true],
    ['Tab on a page control', () => button('Somewhere else'), false],
  ])('%s is left to the browser', (_, on, shift) => {
    openWindow();
    const el = on();
    el.focus();
    if (el === document.body) (document.activeElement as HTMLElement).blur();
    expect(pressTab(el, shift)).toBe(false);
    expect(document.activeElement).toBe(el); // jsdom does not move it
  });

  it('the connect-first panel: the stop after the window goes to Close, the one before it to "Continue without keeping the files ›"', () => {
    vi.mocked(getDocumentArchiveMode).mockReturnValue('device-only');
    openWindow();
    after()!.focus();
    expect(document.activeElement).toBe(close());
    before()!.focus();
    expect(document.activeElement).toBe(button('Continue without keeping the files ›'));
  });

  it('a hidden window has no stops at its ends, and opened again it has them again', () => {
    openWindow();
    fireEvent.click(close());
    expect(before()).toBeNull();
    expect(after()).toBeNull();
    fireEvent.click(button('Upload lab results'));
    after()!.focus();
    expect(document.activeElement).toBe(close());
  });

  it('a control a stylesheet hides (the browser says it is not shown) is skipped', () => {
    openWindow();
    const zone = dropZone();
    // jsdom has no checkVisibility and applies no stylesheet; this one says the drop zone is not shown.
    Object.defineProperty(Element.prototype, 'checkVisibility', { configurable: true, value(this: Element) { return this !== zone; } });
    try {
      before()!.focus();
      expect(document.activeElement).toBe(close()); // Close is now the last control shown
    } finally {
      delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility;
    }
  });

  it('when the browser says no control in the window is shown, either stop keeps the focus and raises no error', () => {
    openWindow();
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => { errors.push(e.error); e.preventDefault(); };
    window.addEventListener('error', onError);
    Object.defineProperty(Element.prototype, 'checkVisibility', { configurable: true, value: () => false });
    try {
      for (const end of [after()!, before()!]) {
        end.focus();
        expect(document.activeElement).toBe(end);
      }
      expect(errors).toEqual([]);
    } finally {
      delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility;
      window.removeEventListener('error', onError);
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

  it('the review: the stop after the window goes to Close, the one before it to the review\'s Cancel, its last control', async () => {
    await review();
    after()!.focus();
    expect(document.activeElement).toBe(close());
    before()!.focus();
    expect(document.activeElement).toBe(cancel());
  });

  it('while it saves, Save and Cancel are disabled: the stop before the window goes to the last control that is not', async () => {
    vi.mocked(saveUpload).mockReturnValue(new Promise(() => {}) as never); // the save is still running
    await review();
    fireEvent.click(button(/^Save /));
    await vi.waitFor(() => expect(cancel().disabled).toBe(true));
    before()!.focus();
    const last = document.activeElement as HTMLElement;
    expect(last).not.toBe(close());
    expect((last as HTMLButtonElement).disabled ?? false).toBe(false);
    expect(document.querySelector('.upload-modal')!.contains(last)).toBe(true);
    after()!.focus();
    expect(document.activeElement).toBe(close());
  });
});
