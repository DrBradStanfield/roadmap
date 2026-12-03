// @vitest-environment jsdom
/**
 * US-14 AC17: the document viewer draws a document's markdown by the iPhone's rules Brad chose:
 * level 5-6 headings, "+" bullets and numbered lines draw as such, and a first heading that repeats
 * the title is not drawn twice. HTML in the text stays text. Made-up document.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { DocumentLightbox } from './DocumentLightbox';
import type { DocumentView } from '@roadmap/health-core/document-save';

vi.mock('../lib/roadmap-data', () => ({ readDocumentFile: vi.fn(), deleteDocument: vi.fn(), getShownErase: () => 'erase-shown' }));
vi.mock('../lib/useIsMobile', () => ({ useIsMobile: () => false }));

const letter = (contentMd: string): DocumentView => ({
  id: 'd1', documentType: 'clinic_letter', title: 'Clinic Letter', documentDate: '2026-02-01', contentMd,
  metadata: {}, sourceFileName: 'letter.pdf', createdAt: '2026-02-01T00:00:00Z', fileRef: '', contentHash: 'sha256-x', mimeType: null,
});

const content = () => document.querySelector('.doc-lightbox-content')!;
/** Each drawn block as "TAG text", a list's items joined by " | ". */
const drawn = () => [...content().children].map((el) => `${el.tagName} ${(el.matches('ol, ul') ? [...el.children] : [el]).map((c) => c.textContent).join(' | ')}`);

beforeEach(() => { HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; }; });
afterEach(cleanup);

describe('US-14 AC17: the viewer draws the iPhone rules', () => {
  it('draws the headings, bullets and numbered lines, and the title once', () => {
    render(<DocumentLightbox doc={letter('# Clinic Letter\n\n## Plan\n1. Continue the dose\n2) Recheck in 3 months\n\n##### Notes\n+ Seen with family\n- No change')} onClose={() => {}} />);
    expect(drawn()).toEqual(['H3 Plan', 'OL 1. Continue the dose | 2) Recheck in 3 months', 'H6 Notes', 'UL Seen with family | No change']);
    expect([...content().querySelectorAll('li')].map((li) => li.textContent)).toEqual(['1. Continue the dose', '2) Recheck in 3 months', 'Seen with family', 'No change']);
  });

  it('keeps HTML in the text as text: no element, no handler', () => {
    render(<DocumentLightbox doc={letter('##### <img src=x onerror=alert(1)>\n+ <script>alert(1)</script>\n1. [x](javascript:alert(1))')} onClose={() => {}} />);
    expect(content().querySelectorAll('img, script, a').length).toBe(0);
    expect([...content().querySelectorAll('*')].flatMap((el) => [...el.attributes].map((a) => a.name)).filter((name) => name.startsWith('on'))).toEqual([]);
    expect(drawn()).toEqual(['H6 <img src=x onerror=alert(1)>', 'UL <script>alert(1)</script>', 'OL 1. x)']);
  });
});
