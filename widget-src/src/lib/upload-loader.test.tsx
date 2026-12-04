// @vitest-environment jsdom
/**
 * US-12 AC34: the upload window's code is a lazy chunk of the tool, loaded once per page on an upload control's
 * pointer, focus or touch, or on its press. A press opens the window's frame at once ("Preparing upload..." and
 * Cancel); the window takes its place when the code lands. Closing the frame leaves the load running and gives the
 * focus back. A failed load a press asked for is reported once, as a failed upload always was, and said in the frame
 * if it is still open; a hover's prefetch fails silently; the next press asks again under the next attempt
 * (?retry=n). Leaving the page closes the frame and forgets the press. Synthetic: the import is a promise each test
 * settles; the page mirrors HealthTool's wiring.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback } from 'react';
import { REFUSED_TEXT, UPLOAD_TEXT } from '@roadmap/health-core/upload-text';
import { Sentry } from './sentry';
import { trackProductEvent } from './server-api';

vi.mock('./sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./server-api', () => ({ trackProductEvent: vi.fn() }));
const imports = vi.hoisted(() => ({ attempts: [] as number[], settle: [] as Array<{ resolve: (code: unknown) => void; reject: (err: unknown) => void }> }));
vi.mock('../upload-import', () => ({
  importUpload: (attempt: number) => {
    imports.attempts.push(attempt);
    return new Promise((resolve, reject) => imports.settle.push({ resolve, reject }));
  },
}));

const CODE = { UploadModal: () => null };

/** A fresh page module each test: the load state is the page's, at module level. */
async function page() {
  const { UPLOAD_INTENT, pressUpload, useUploadLoad, closeUploadShell } = await import('./upload-loader');
  const { UploadShell } = await import('../components/UploadShell');
  const opened: Array<HTMLElement | null> = [];
  function Page() {
    const load = useUploadLoad(useCallback((opener: HTMLElement | null) => { opened.push(opener); }, []));
    return (
      <>
        <button type="button" {...UPLOAD_INTENT} onClick={(e) => pressUpload(e.currentTarget)}>Upload labs</button>
        <button type="button" onClick={(e) => pressUpload(e.currentTarget)}>Upload your lab results</button>
        {(load.kind === 'loading' || load.kind === 'failed') && load.shell && <UploadShell mode={load.kind} opener={load.shell.opener} onClose={closeUploadShell}/>}
      </>
    );
  }
  const view = render(<Page/>);
  return { opened, view, Page, button: screen.getByRole('button', { name: 'Upload labs' }), other: screen.getByRole('button', { name: 'Upload your lab results' }) };
}
const press = (b: HTMLElement) => { b.focus(); fireEvent.click(b); };
const land = async (i: number) => { await act(async () => { imports.settle[i].resolve(CODE); }); };
const fail = async (i: number) => { await act(async () => { imports.settle[i].reject(new Error('Synthetic: failed to fetch')); }); };
const frame = () => document.querySelector('dialog.upload-modal-backdrop');
const reports = () => vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'upload_extract_failed').length;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; }; // jsdom has none
  vi.resetModules();
  imports.attempts = [];
  imports.settle = [];
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('US-12 AC34: the upload window loads on intent or press', () => {
  it('a pointer starts the one load; a press opens the frame at once with "Preparing upload..." and Cancel; the window takes its place', async () => {
    const { opened, button } = await page();
    fireEvent.pointerEnter(button);
    fireEvent.focus(button);
    expect(imports.attempts).toEqual([0]);
    press(button);
    expect(frame()).not.toBeNull();
    expect(screen.getByText(UPLOAD_TEXT.preparing)).toBeTruthy();
    expect(screen.getByRole('button', { name: UPLOAD_TEXT.cancel })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Upload Health Records');
    expect(button.hasAttribute('aria-busy')).toBe(false);
    // The page's scroll is left alone, as the window leaves it: no shift where scrollbars take space.
    expect([document.documentElement.style.overflowX, document.documentElement.style.overflowY]).toEqual(['', '']);
    await land(0);
    expect(opened).toEqual([button]);
    expect(frame()).toBeNull();
    expect(imports.attempts).toEqual([0]);
  });

  it('once loaded, a press opens the window at once, with no frame', async () => {
    const { opened, button } = await page();
    fireEvent.touchStart(button);
    await land(0);
    press(button);
    expect(opened).toEqual([button]);
    expect(frame()).toBeNull();
  });

  it('Cancel closes the frame and gives the focus back; the load carries on and the next press opens at once', async () => {
    const { opened, button } = await page();
    press(button);
    fireEvent.click(screen.getByRole('button', { name: UPLOAD_TEXT.cancel }));
    expect(frame()).toBeNull();
    expect(document.activeElement).toBe(button);
    await land(0);
    expect(opened).toEqual([]);
    press(button);
    expect(opened).toEqual([button]);
  });

  it('a load still on its way when the frame was closed: the next press opens the frame again', async () => {
    const { opened, button } = await page();
    press(button);
    fireEvent.click(screen.getByRole('button', { name: UPLOAD_TEXT.cancel }));
    press(button);
    expect(screen.getByText(UPLOAD_TEXT.preparing)).toBeTruthy();
    await land(0);
    expect(opened).toEqual([button]);
  });

  it('a press, then Cancel, then a failed load: reported once, nothing shown; the next press retries and opens', async () => {
    const { opened, button } = await page();
    press(button);
    fireEvent.click(screen.getByRole('button', { name: UPLOAD_TEXT.cancel }));
    await fail(0);
    expect(frame()).toBeNull();
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(vi.mocked(Sentry.captureException).mock.calls[0][1]).toEqual({ tags: { feature: 'upload', uploadErrorCode: 'unknown' } });
    expect(reports()).toBe(1);
    press(button);
    expect(imports.attempts).toEqual([0, 1]);
    await land(1);
    expect(opened).toEqual([button]);
  });

  it('Escape on the frame closes it the same way', async () => {
    const { opened, button } = await page();
    press(button);
    fireEvent(frame()!, new Event('cancel', { cancelable: true }));
    expect(frame()).toBeNull();
    expect(document.activeElement).toBe(button);
    await land(0);
    expect(opened).toEqual([]);
  });

  it('a failed load the open frame waited for: the failure words in the frame, one Sentry report, one upload_extract_failed; the next press retries as attempt 1 and opens', async () => {
    const { opened, button } = await page();
    press(button);
    screen.getByRole('button', { name: UPLOAD_TEXT.cancel }).focus();
    await fail(0);
    expect(screen.getByRole('alert').textContent).toBe(REFUSED_TEXT.server);
    // Cancel went with the failure; the focus on it goes to the frame's title, not to the page.
    expect(document.activeElement?.textContent).toBe('Upload Health Records');
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(vi.mocked(Sentry.captureException).mock.calls[0][1]).toEqual({ tags: { feature: 'upload', uploadErrorCode: 'unknown' } });
    expect(reports()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(frame()).toBeNull();
    expect(document.activeElement).toBe(button);
    fireEvent.pointerEnter(button);
    expect(imports.attempts).toEqual([0]); // hovering does not retry
    press(button);
    expect(screen.getByText(UPLOAD_TEXT.preparing)).toBeTruthy();
    expect(imports.attempts).toEqual([0, 1]);
    await land(1);
    expect(opened).toEqual([button]);
    expect(reports()).toBe(1);
  });

  it('the latest press becomes the frame\'s control: after a failure, a press from a second control retries, the window opens from it, and closing the first frame does not pull the focus back to the first control', async () => {
    const { opened, button, other } = await page();
    press(button);
    await fail(0);
    press(other);
    expect(imports.attempts).toEqual([0, 1]);
    await land(1);
    expect(opened).toEqual([other]);
    expect(frame()).toBeNull();
    expect(document.activeElement).toBe(other);
  });

  it('a failed hover prefetch says and reports nothing; the press asks again', async () => {
    const { button } = await page();
    fireEvent.pointerEnter(button);
    await fail(0);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(Sentry.captureException).not.toHaveBeenCalled();
    press(button);
    expect(imports.attempts).toEqual([0, 1]);
  });

  it('leaving the page closes the frame and forgets the press: a late failure reports nothing, and the next page draws no frame', async () => {
    const { view, Page } = await page();
    press(screen.getByRole('button', { name: 'Upload labs' }));
    view.unmount();
    await fail(0);
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(reports()).toBe(0);
    render(<Page/>);
    expect(frame()).toBeNull();
  });
});
