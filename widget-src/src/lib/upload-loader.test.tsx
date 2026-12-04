// @vitest-environment jsdom
/**
 * US-12 AC34: the upload window's code is a lazy chunk of the tool, loaded once per page on an upload control's
 * pointer, focus or touch, or on its press. A press that waits shows that control busy and opens the window when
 * the code lands, unless the focus moved or Escape was pressed; once loaded a press opens at once. A failed load a
 * press waited for says and reports what a failed upload always has, once; the next press asks again under the
 * next attempt (?retry=n). Synthetic: the import is a promise each test settles.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { REFUSED_TEXT } from '@roadmap/health-core/upload-text';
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

/** A fresh page each test: the load state is the page's, at module level. */
async function page() {
  const { UPLOAD_INTENT, pressUpload, useUploadLoad, dismissUploadFailure } = await import('./upload-loader');
  const { UploadLoadFailed } = await import('../components/UploadLoadFailed');
  const opened: Array<HTMLElement | null> = [];
  function Page() {
    const [, setOpen] = useState<HTMLElement | null>(null);
    const load = useUploadLoad(useCallback((opener: HTMLElement | null) => { opened.push(opener); setOpen(opener); }, []));
    return (
      <>
        <button type="button" {...UPLOAD_INTENT} onClick={(e) => pressUpload(e.currentTarget)}>Upload labs</button>
        <button type="button">Elsewhere</button>
        {load.kind === 'failed' && load.notice && <UploadLoadFailed opener={load.notice.opener} onClose={dismissUploadFailure}/>}
      </>
    );
  }
  render(<Page/>);
  return { opened, button: screen.getByRole('button', { name: 'Upload labs' }) };
}
const land = async (i: number) => { await act(async () => { imports.settle[i].resolve(CODE); }); };
const fail = async (i: number) => { await act(async () => { imports.settle[i].reject(new Error('Synthetic: failed to fetch')); }); };

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; }; // jsdom has none; the notice is a <dialog>
  vi.resetModules();
  imports.attempts = [];
  imports.settle = [];
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('US-12 AC34: the upload window loads on intent or press', () => {
  it('a pointer on the control starts the one load; a press then waits busy and opens from that control', async () => {
    const { opened, button } = await page();
    fireEvent.pointerEnter(button);
    fireEvent.focus(button);
    expect(imports.attempts).toEqual([0]);
    button.focus();
    fireEvent.click(button);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(opened).toEqual([]);
    await land(0);
    expect(opened).toEqual([button]);
    expect(button.hasAttribute('aria-busy')).toBe(false);
    expect(imports.attempts).toEqual([0]);
  });

  it('once loaded, a press opens at once', async () => {
    const { opened, button } = await page();
    fireEvent.touchStart(button);
    await land(0);
    expect(opened).toEqual([]);
    fireEvent.click(button);
    expect(opened).toEqual([button]);
    expect(button.hasAttribute('aria-busy')).toBe(false);
  });

  it('Escape while the press waits: the window does not open when the code lands; the next press opens at once', async () => {
    const { opened, button } = await page();
    fireEvent.click(button);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button.hasAttribute('aria-busy')).toBe(false);
    await land(0);
    expect(opened).toEqual([]);
    fireEvent.click(button);
    expect(opened).toEqual([button]);
  });

  it('the focus moved while the press waited: the window does not open', async () => {
    const { opened, button } = await page();
    button.focus();
    fireEvent.click(button);
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    await land(0);
    expect(opened).toEqual([]);
  });

  it('a failed load a press waited for: the failure words, one Sentry report, one upload_extract_failed; the next press retries as attempt 1 and opens', async () => {
    const { opened, button } = await page();
    fireEvent.click(button);
    await fail(0);
    expect(screen.getByRole('alert').textContent).toBe(REFUSED_TEXT.server);
    expect(button.hasAttribute('aria-busy')).toBe(false);
    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(vi.mocked(Sentry.captureException).mock.calls[0][1]).toEqual({ tags: { feature: 'upload', uploadErrorCode: 'unknown' } });
    expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'upload_extract_failed')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(button); // the focus goes back to the control pressed
    fireEvent.pointerEnter(button);
    expect(imports.attempts).toEqual([0]); // hovering does not retry
    fireEvent.click(button);
    expect(imports.attempts).toEqual([0, 1]);
    await land(1);
    expect(opened).toEqual([button]);
    expect(Sentry.captureException).toHaveBeenCalledOnce();
  });

  it('a failed load nobody pressed for says and reports nothing; the press asks again', async () => {
    const { button } = await page();
    fireEvent.pointerEnter(button);
    await fail(0);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(Sentry.captureException).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(imports.attempts).toEqual([0, 1]);
  });
});
