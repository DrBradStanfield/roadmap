// @vitest-environment jsdom
/**
 * US-14 AC3: "View original file" opens only a vetted passive type in a tab.
 * A blob: URL opened top-level runs with the page's origin, so an archived
 * SVG or HTML would run script beside the cloud tokens in localStorage.
 * Anything else is re-typed as application/octet-stream and downloaded.
 */
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DocumentLightbox } from './DocumentLightbox';
import { deleteDocument, readDocumentFile } from '../lib/roadmap-data';
import { cascaded, focusOn, parseRules, withImports } from '../testing/css-cascade';
import type { DocumentView } from '@roadmap/health-core/document-save';

vi.mock('../lib/roadmap-data', () => ({ readDocumentFile: vi.fn(), deleteDocument: vi.fn(), getShownErase: () => 'erase-shown' }));
vi.mock('../lib/useIsMobile', () => ({ useIsMobile: () => false }));

const doc = (fileRef: string, mimeType: string | null = null): DocumentView => ({
  id: 'd1', documentType: 'other', title: 'Scan', documentDate: '2024-06-01', contentMd: 'text',
  metadata: {}, sourceFileName: 'scan', createdAt: '2024-06-01T00:00:00Z', fileRef, contentHash: 'sha256-x', mimeType,
});

let opened: Blob[];
let open: ReturnType<typeof vi.spyOn>;
let click: ReturnType<typeof vi.spyOn>;
let downloads: string[];

beforeEach(() => {
  // restoreAllMocks leaves a module mock's calls and answers in place; each test starts with none.
  vi.mocked(deleteDocument).mockReset();
  vi.mocked(readDocumentFile).mockReset();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; }; // jsdom has none; the viewer is a <dialog> (US-14 AC7a)
  opened = [];
  downloads = [];
  URL.createObjectURL = vi.fn((b: Blob) => { opened.push(b); return 'blob:x'; }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  open = vi.spyOn(window, 'open').mockImplementation(() => null);
  click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function viewOriginal(fileRef: string, blob: Blob, mimeType: string | null = null) {
  vi.mocked(readDocumentFile).mockResolvedValue(blob);
  render(<DocumentLightbox doc={doc(fileRef, mimeType)} onClose={() => {}} />);
  fireEvent.click(screen.getByText('View original file'));
  await waitFor(() => expect(opened).toHaveLength(1));
  expect(readDocumentFile).toHaveBeenCalledWith(fileRef, 'sha256-x'); // Drive finds the file by it (US-10 AC4e)
}

describe('US-14 AC3: View original never opens an active type', () => {
  it('downloads an archived SVG as octet-stream and never opens it', async () => {
    await viewOriginal('Other documents/2024-06-01 Scan.svg', new Blob(['<svg onload="alert(1)"/>'], { type: 'image/svg+xml' }));
    expect(open).not.toHaveBeenCalled();
    expect(opened[0].type).toBe('application/octet-stream');
    expect(click).toHaveBeenCalledTimes(1);
    expect(downloads).toEqual(['2024-06-01 Scan.svg']);
  });

  it('downloads when the bytes are typed active under a passive extension', async () => {
    await viewOriginal('Other documents/2024-06-01 Scan.png', new Blob(['<svg/>'], { type: 'image/svg+xml' }));
    expect(open).not.toHaveBeenCalled();
    expect(opened[0].type).toBe('application/octet-stream');
  });

  it('downloads a .docx rather than opening it', async () => {
    await viewOriginal('Other documents/2024-06-01 Letter.docx', new Blob(['x']));
    expect(open).not.toHaveBeenCalled();
    expect(downloads).toEqual(['2024-06-01 Letter.docx']);
  });

  it('opens a PDF in a tab, typed as a PDF even when the backend returns untyped bytes', async () => {
    await viewOriginal('Lab reports/2024-06-01 Panel.pdf', new Blob(['%PDF-1.4']));
    expect(open).toHaveBeenCalledWith('blob:x', '_blank', 'noopener');
    expect(opened[0].type).toBe('application/pdf');
    expect(click).not.toHaveBeenCalled();
  });
});

describe('US-14 AC18: a file that arrives after the viewer closed is dropped', () => {
  it('opens and downloads nothing', async () => {
    let arrive!: (b: Blob) => void;
    vi.mocked(readDocumentFile).mockReturnValue(new Promise((r) => { arrive = r; }));
    const view = render(<DocumentLightbox doc={doc('Lab reports/2024-06-01 Panel.pdf')} onClose={() => {}} />);
    fireEvent.click(screen.getByText('View original file'));
    view.unmount();
    await act(async () => { arrive(new Blob(['%PDF-1.4'])); });
    expect(opened).toHaveLength(0);
    expect(open).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });
});

// US-14 AC14: the web and the iPhone decide by one rule (health-core originalPreview): the
// extension decides; with none, the row's stored type does, and only a passive kind opens.
describe('US-14 AC14: View original follows the shared rule', () => {
  it('opens an original with no extension by its stored passive type, typed by the table', async () => {
    await viewOriginal('Other documents/2024-06-01 Scan', new Blob(['png']), 'IMAGE/PNG; charset=binary');
    expect(open).toHaveBeenCalledWith('blob:x', '_blank', 'noopener');
    expect(opened[0].type).toBe('image/png');
    expect(click).not.toHaveBeenCalled();
  });

  it('opens a name that looks active but has no extension only as the table type (PR 2204 review R4)', async () => {
    await viewOriginal('Other documents/evil.html ', new Blob(['png'], { type: 'application/octet-stream' }), 'image/png; name=evil.html');
    expect(open).toHaveBeenCalledWith('blob:x', '_blank', 'noopener');
    expect(opened[0].type).toBe('image/png');
  });

  it('downloads an original with no extension whose stored type can carry script', async () => {
    await viewOriginal('Other documents/2024-06-01 Scan', new Blob(['<svg/>']), 'image/svg+xml');
    expect(open).not.toHaveBeenCalled();
    expect(opened[0].type).toBe('application/octet-stream');
    expect(downloads).toEqual(['2024-06-01 Scan']);
  });

  it('downloads an original with no extension and no stored type', async () => {
    await viewOriginal('Other documents/2024-06-01 Scan', new Blob(['x'], { type: 'image/png' }));
    expect(open).not.toHaveBeenCalled();
    expect(opened[0].type).toBe('application/octet-stream');
  });

  it('downloads when the served bytes disagree with a passive stored type', async () => {
    await viewOriginal('Other documents/2024-06-01 Scan', new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'image/png');
    expect(open).not.toHaveBeenCalled();
    expect(opened[0].type).toBe('application/octet-stream');
  });

  it('a passive stored type never rescues an unknown or active extension', async () => {
    await viewOriginal('Other documents/2024-06-01 Scan.svg', new Blob(['<svg/>']), 'image/png');
    expect(open).not.toHaveBeenCalled();
    expect(downloads).toEqual(['2024-06-01 Scan.svg']);
  });

  it('downloads when the stored type is not the extension\'s own', async () => {
    await viewOriginal('Lab reports/2024-06-01 Panel.pdf', new Blob(['%PDF-1.4']), 'image/png');
    expect(open).not.toHaveBeenCalled();
    expect(opened[0].type).toBe('application/octet-stream');
  });
});

// US-14 AC9 (A7): delete and "View original file" each run on one named state, and an answer
// that throws gives the button back instead of leaving it on "Deleting..." or "Opening…".
// The state x event table itself: packages/health-core/src/document-original-cases.test.ts.
describe('US-14 AC9: delete and view original never stick', () => {
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

  it('delete asks once, then deletes and closes', async () => {
    vi.mocked(deleteDocument).mockResolvedValue(true);
    const onClose = vi.fn();
    const onDeleted = vi.fn();
    render(<DocumentLightbox doc={doc('')} onClose={onClose} onDeleted={onDeleted} />);
    fireEvent.click(button('Delete Document'));
    expect(deleteDocument).not.toHaveBeenCalled();
    fireEvent.click(button('Confirm Delete'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onDeleted).toHaveBeenCalledWith('d1');
    expect(deleteDocument).toHaveBeenCalledWith('d1', 'erase-shown'); // the erase shown at the press (H20)
  });

  it('a delete the record refuses goes back to the first press', async () => {
    vi.mocked(deleteDocument).mockResolvedValue(false);
    const onClose = vi.fn();
    render(<DocumentLightbox doc={doc('')} onClose={onClose} />);
    fireEvent.click(button('Delete Document'));
    fireEvent.click(button('Confirm Delete'));
    await waitFor(() => expect(button('Delete Document').disabled).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a delete that throws gives the button back', async () => {
    vi.mocked(deleteDocument).mockRejectedValue(new Error('store gone'));
    render(<DocumentLightbox doc={doc('')} onClose={() => {}} />);
    fireEvent.click(button('Delete Document'));
    fireEvent.click(button('Confirm Delete'));
    await waitFor(() => expect(button('Delete Document').disabled).toBe(false));
  });

  it('a missing original says so and gives the button back', async () => {
    vi.mocked(readDocumentFile).mockResolvedValue(null);
    render(<DocumentLightbox doc={doc('Lab reports/2024-06-01 Panel.pdf')} onClose={() => {}} />);
    fireEvent.click(button('View original file'));
    expect(await screen.findByText('Could not load the original file from your cloud storage.')).toBeTruthy();
    expect(button('View original file').disabled).toBe(false);
  });

  it('a read that throws says so and gives the button back', async () => {
    vi.mocked(readDocumentFile).mockRejectedValue(new Error('network'));
    render(<DocumentLightbox doc={doc('Lab reports/2024-06-01 Panel.pdf')} onClose={() => {}} />);
    fireEvent.click(button('View original file'));
    expect(await screen.findByText('Could not load the original file from your cloud storage.')).toBeTruthy();
    expect(button('View original file').disabled).toBe(false);
  });
});

// US-14 AC9a: the line saying the original could not be read is an alert, so a screen reader says it.
describe('US-14 AC9a: a failed "View original file" is announced', () => {
  it.each([
    ['the original is missing', () => vi.mocked(readDocumentFile).mockResolvedValue(null)],
    ['the read throws', () => vi.mocked(readDocumentFile).mockRejectedValue(new Error('network'))],
  ])('%s: the line is an alert, and a second failure is a new one', async (_case, arrange) => {
    arrange();
    render(<DocumentLightbox doc={doc('Lab reports/2024-06-01 Panel.pdf')} onClose={() => {}} />);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View original file' }));
    const first = await screen.findByRole('alert');
    expect([first.textContent, first.className]).toEqual(['Could not load the original file from your cloud storage.', 'doc-view-original-error']);
    fireEvent.click(screen.getByRole('button', { name: 'View original file' }));
    await waitFor(() => expect(screen.getByRole('alert')).not.toBe(first));
  });
});

describe('US-14 AC9b: a document that could not be deleted says so', () => {
  const pressTwice = () => ['Delete Document', 'Confirm Delete'].forEach((name) => fireEvent.click(screen.getByRole('button', { name })));

  it.each([
    ['the record refuses it', () => vi.mocked(deleteDocument).mockResolvedValueOnce(false).mockResolvedValueOnce(false)],
    ['the delete throws', () => vi.mocked(deleteDocument).mockRejectedValueOnce(new Error('gone')).mockRejectedValueOnce(new Error('gone'))],
  ])('%s: one alert, a redraw keeps it, a second failure is a new one, and a try that works closes', async (_case, arrange) => {
    arrange().mockResolvedValueOnce(true);
    const onClose = vi.fn();
    const view = render(<DocumentLightbox doc={doc('')} onClose={onClose} />);
    pressTwice();
    const first = await screen.findByRole('alert');
    expect([first.textContent, first.className]).toEqual(['Could not delete this document. Please try again.', 'doc-view-original-error']);
    expect(screen.getByRole('button', { name: 'Delete Document' }).className).toBe('doc-delete-btn');
    view.rerender(<DocumentLightbox doc={doc('')} onClose={onClose} />);
    expect(screen.getByRole('alert')).toBe(first);
    pressTwice();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await screen.findByRole('alert')).not.toBe(first);
    expect(onClose).not.toHaveBeenCalled();
    pressTwice();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// `noopener` hides whether the tab opened, so the link is there either way.
describe('US-14 AC20: once the original is read, "View original file" is a link to it', () => {
  const REF = 'Lab reports/2024-06-01 Panel.pdf';
  const button = () => screen.getByRole('button', { name: 'View original file' });

  it('the link opens the file already read, cut off from this page, and takes the focus the button had', async () => {
    vi.mocked(readDocumentFile).mockResolvedValue(new Blob(['%PDF-1.4']));
    const view = render(<DocumentLightbox doc={doc(REF)} onClose={() => {}} />);
    button().focus();
    fireEvent.click(button());
    const link = await screen.findByRole('link', { name: 'View original file' });
    expect(open).toHaveBeenCalledExactlyOnceWith('blob:x', '_blank', 'noopener');
    expect(['href', 'target', 'rel'].map((name) => link.getAttribute(name))).toEqual(['blob:x', '_blank', 'noopener']);
    expect(document.activeElement).toBe(link);
    expect([screen.queryByRole('button', { name: 'View original file' }), screen.queryByRole('alert')]).toEqual([null, null]);
    vi.useFakeTimers();
    view.unmount();
    vi.advanceTimersByTime(59_999);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled(); // a tab may still be loading it
    vi.advanceTimersByTime(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:x');
    vi.useRealTimers();
  });

  it('leaves the focus where the person has moved it', async () => {
    let arrive!: (b: Blob) => void;
    vi.mocked(readDocumentFile).mockReturnValue(new Promise((r) => { arrive = r; }));
    render(<DocumentLightbox doc={doc(REF)} onClose={() => {}} />);
    fireEvent.click(button());
    const other = screen.getByRole('button', { name: 'Delete Document' });
    other.focus();
    await act(async () => { arrive(new Blob(['%PDF-1.4'])); });
    expect(screen.getByRole('link', { name: 'View original file' })).toBeTruthy();
    expect(document.activeElement).toBe(other);
  });

  it('a file that may only download keeps the button, and its address is released', async () => {
    const later = vi.spyOn(globalThis, 'setTimeout');
    await viewOriginal('Other documents/2024-06-01 Scan.svg', new Blob(['<svg/>'], { type: 'image/svg+xml' }));
    expect(button()).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    (later.mock.calls.find(([, ms]) => ms === 60_000)![0] as () => void)();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:x');
  });

  // Chromium's own rules for the two tags come first. `:where` lets any rule of ours beat them, as in a browser.
  it('the link is drawn as the button was, at every width, hovered and focused', async () => {
    const browser = `
      :where(button) { display: inline-block; box-sizing: border-box; font-family: Arial; line-height: normal; text-align: center; text-decoration: none; color: black; cursor: default; outline-offset: 0px; }
      :where(a) { display: inline; box-sizing: content-box; font-family: inherit; line-height: inherit; text-align: start; text-decoration: underline; color: blue; cursor: pointer; outline-offset: 1px; }`;
    const rules = parseRules(browser + withImports(resolve(__dirname, '../styles.css')) + withImports(resolve(__dirname, 'DocumentLightbox.css')));
    const PROPERTIES = ['display', 'box-sizing', 'font-family', 'font-size', 'font-weight', 'line-height', 'text-align', 'text-decoration', 'color', 'cursor',
      'background', 'border', 'border-radius', 'padding', 'margin', 'min-height', 'flex', 'outline-offset', 'align-items', 'justify-content'];
    const drawn = (el: HTMLElement) => {
      const sheet = el.closest('.doc-lightbox')!;
      return [[390, true], [1440, false]].flatMap(([width, phone]) => {
        sheet.classList.toggle('upload-modal--mobile', phone as boolean);
        return [[], focusOn(el), [[el, [':hover']]] as Array<[Element, string[]]>].map((states) =>
          PROPERTIES.map((property) => `${width} ${property}: ${cascaded(el, property, { width: width as number, states }, rules)}`));
      });
    };
    vi.mocked(readDocumentFile).mockResolvedValue(new Blob(['%PDF-1.4']));
    render(<DocumentLightbox doc={doc(REF)} onClose={() => {}} />);
    const before = drawn(button());
    expect(before[0]).toContain('390 min-height: 44px');
    fireEvent.click(button());
    expect(drawn(await screen.findByRole('link', { name: 'View original file' }))).toEqual(before);
  });
});
