// @vitest-environment jsdom
/**
 * US-14 AC7a: the document viewer is a modal dialog, opened with showModal()
 * through the shared hook, src/lib/use-dialog.ts (US-09 AC34). It is named by the
 * document's title, takes the focus to that title, and gives the focus back to
 * the row that opened it when it closes. Before this it was a plain box: the
 * focus stayed on the row behind the backdrop and Tab walked the page behind.
 * jsdom has no showModal, so the stub does what the tests need: it opens the
 * dialog and moves the focus to its first button, as Firefox does (Chromium
 * and WebKit focus the title itself). jsdom does not move the focus on Tab, so
 * Tab order is not tested here. jsdom also keeps `overflow` apart from
 * `overflow-x` and `overflow-y`; the stub below makes it the shorthand a
 * browser has (it sets both, and reads '' unless both are set). Synthetic
 * document only.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StrictMode, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DocumentLightbox } from './DocumentLightbox';
import { deleteDocument } from '../lib/roadmap-data';
import type { DocumentView } from '@roadmap/health-core/document-save';

vi.mock('../lib/roadmap-data', () => ({ readDocumentFile: vi.fn(), deleteDocument: vi.fn(), getShownErase: vi.fn(() => '') }));
vi.mock('../lib/useIsMobile', () => ({ useIsMobile: () => false }));

const doc: DocumentView = {
  id: 'd1', documentType: 'scan_result', title: 'Synthetic chest X-ray', documentDate: '2024-06-01',
  contentMd: 'No acute findings. See [the synthetic guide](https://example.org/guide).', metadata: {},
  sourceFileName: 'scan', createdAt: '2024-06-01T00:00:00Z', fileRef: 'Documents/scan.pdf', contentHash: 'sha256-x',
  mimeType: null,
};

const shown: HTMLDialogElement[] = [];
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    shown.push(this);
    this.setAttribute('open', '');
    this.querySelector('button')?.focus();
  };
  Object.defineProperty(Object.getPrototypeOf(document.documentElement.style), 'overflow', {
    configurable: true,
    get(this: CSSStyleDeclaration) { const x = this.overflowX, y = this.overflowY; return x && y ? (x === y ? x : `${x} ${y}`) : ''; },
    set(this: CSSStyleDeclaration, value: string) { const [x = '', y = x] = value.split(' ').filter(Boolean); this.overflowX = x; this.overflowY = y; },
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); shown.length = 0; document.documentElement.removeAttribute('style'); });

/** A documents list as MyHealth draws it: a row button opens the viewer, a delete takes the row away. */
function Page({ shownDoc = doc }: { shownDoc?: DocumentView }) {
  // The row hands the viewer itself as the opener, from the click, as MyHealth's rows do (US-14 AC15).
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const [listed, setListed] = useState(true);
  return <>
    <input aria-label="Earlier box" />
    {listed && <button type="button" onClick={(e) => setOpener(e.currentTarget)}>Synthetic chest X-ray row</button>}
    {opener && <DocumentLightbox doc={shownDoc} opener={opener} onClose={() => setOpener(null)} onDeleted={() => setListed(false)} />}
  </>;
}

function openFromRow(strict = false, shownDoc = doc) {
  render(strict ? <StrictMode><Page shownDoc={shownDoc} /></StrictMode> : <Page shownDoc={shownDoc} />);
  const row = screen.getByRole('button', { name: 'Synthetic chest X-ray row' });
  row.focus();
  fireEvent.click(row);
  return row;
}

const dialog = () => screen.getByRole('dialog', { name: 'Synthetic chest X-ray' }) as HTMLDialogElement;
const title = () => screen.getByRole('heading', { name: 'Synthetic chest X-ray' });
const button = (name: string) => screen.getByRole('button', { name });

describe('US-14 AC7a: the document viewer is a modal dialog', () => {
  it.each([false, true])('opens with showModal, named by its title, and moves the focus to that title (StrictMode %s)', (strict) => {
    openFromRow(strict);
    expect(dialog().tagName).toBe('DIALOG');
    expect(shown.at(-1)).toBe(dialog());
    expect(dialog().contains(button('Close'))).toBe(true);
    expect(document.activeElement).toBe(title());
    expect(document.documentElement.style.overflow).toBe('hidden');
  });

  it.each([
    ['Close', () => fireEvent.click(button('Close'))],
    ['Escape (the dialog\'s cancel)', () => fireEvent(dialog(), new Event('cancel', { cancelable: true }))],
    ['a click on the backdrop', () => fireEvent.click(dialog())],
  ])('%s closes it and gives the focus back to the row that opened it', (_, close) => {
    const row = openFromRow();
    expect(document.activeElement).toBe(title());
    close();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(row);
    expect(document.documentElement.style.overflow).toBe('');
  });

  // A row with no title, or a null one, is kept readable (US-65 AC1), so the viewer can get one.
  it.each(['', '   ', undefined, null])('a document with a missing or blank title (%j) is named "Untitled", and the focus goes to that title', (blank) => {
    openFromRow(false, { ...doc, title: blank as string });
    const named = screen.getByRole('dialog', { name: 'Untitled' });
    expect(named.querySelector('h3')?.textContent).toBe('Untitled');
    expect(document.activeElement).toBe(named.querySelector('h3'));
  });

  it.each([
    ['overflow-y only', { overflowY: 'scroll' }],
    ['overflow-x and overflow-y apart', { overflowX: 'clip', overflowY: 'auto' }],
    ['overflow on both', { overflowX: 'auto', overflowY: 'auto' }],
  ])('closing gives back the overflow the host page had set on <html> (%s)', (_, host) => {
    Object.assign(document.documentElement.style, host);
    const before = [document.documentElement.style.overflowX, document.documentElement.style.overflowY];
    openFromRow();
    expect(document.documentElement.style.overflow).toBe('hidden');
    fireEvent.click(button('Close'));
    expect([document.documentElement.style.overflowX, document.documentElement.style.overflowY]).toEqual(before);
  });

  it('a click inside the box does not close it', () => {
    openFromRow();
    fireEvent.click(screen.getByText(/No acute findings/));
    expect(dialog()).toBeTruthy();
  });

  it('a delete that takes the row away closes it and leaves the focus on the page body', async () => {
    vi.mocked(deleteDocument).mockResolvedValue(true);
    openFromRow();
    fireEvent.click(button('Delete Document'));
    fireEvent.click(button('Confirm Delete'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Synthetic chest X-ray row' })).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('no key is held back from the browser: Tab, Enter, Space, the arrows, Page Up and Down, Home and End', () => {
    openFromRow();
    const text = document.querySelector<HTMLElement>('.doc-lightbox-content')!;
    const keys = ['Tab', 'Enter', ' ', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End'];
    for (const target of [title(), button('Close'), text, button('Delete Document')]) {
      for (const key of keys) expect(fireEvent.keyDown(target, { key }), `${key} on ${target.tagName}`).toBe(true);
      expect(fireEvent.keyDown(target, { key: 'Tab', shiftKey: true })).toBe(true);
    }
    expect(dialog()).toBeTruthy();
  });
});

/**
 * US-14 AC15: the focus goes back to the control that opened the viewer, never to
 * whatever held the focus before. Safari on a Mac does not focus a button on a
 * mouse click, so `document.activeElement` at opening is not the row: it was the
 * box the person typed in earlier, and closing jumped the page back to it
 * (live WebKit probe, 2026-12-02: y=7527 to y=69). jsdom focuses nothing on a
 * click either, so a click here models Safari.
 */
describe('US-14 AC15: closing gives the focus back to the row clicked, not to what held it before', () => {
  function openBySafariClick() {
    render(<Page />);
    const earlier = screen.getByRole('textbox', { name: 'Earlier box' });
    earlier.focus();
    const row = screen.getByRole('button', { name: 'Synthetic chest X-ray row' });
    fireEvent.click(row); // no focus move: Safari's mouse click
    expect(document.activeElement).toBe(title());
    return { earlier, row, earlierFocus: vi.spyOn(earlier, 'focus'), rowFocus: vi.spyOn(row, 'focus') };
  }

  it.each([
    ['Close', () => fireEvent.click(button('Close'))],
    ['Escape (the dialog\'s cancel)', () => fireEvent(dialog(), new Event('cancel', { cancelable: true }))],
    ['a click on the backdrop', () => fireEvent.click(dialog())],
  ])('%s: the focus lands on the row, without scrolling the page', (_, close) => {
    const { row, earlierFocus, rowFocus } = openBySafariClick();
    close();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(row);
    expect(rowFocus).toHaveBeenCalledWith({ preventScroll: true });
    expect(earlierFocus).not.toHaveBeenCalled();
  });

  it('a delete that takes the row away moves the focus nowhere: not to the earlier box', async () => {
    vi.mocked(deleteDocument).mockResolvedValue(true);
    const { earlier, earlierFocus, rowFocus } = openBySafariClick();
    fireEvent.click(button('Delete Document'));
    fireEvent.click(button('Confirm Delete'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Synthetic chest X-ray row' })).toBeNull();
    expect(earlierFocus).not.toHaveBeenCalled();
    expect(rowFocus).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(earlier);
  });

  it('a viewer opened with no known opener moves the focus nowhere when it closes', () => {
    render(<input aria-label="Earlier box" />);
    const earlier = screen.getByRole('textbox', { name: 'Earlier box' });
    earlier.focus();
    const earlierFocus = vi.spyOn(earlier, 'focus');
    const viewer = render(<DocumentLightbox doc={doc} opener={null} onClose={() => {}} />);
    expect(document.activeElement).toBe(title());
    viewer.unmount();
    expect(earlierFocus).not.toHaveBeenCalled();
  });
});
