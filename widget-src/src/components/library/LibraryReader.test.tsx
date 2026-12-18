// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { LIBRARY_PAGES, type LibraryBlock } from '@roadmap/health-core/library/index';
import { libraryReading, pieceBlocks, type ReadingPiece } from '@roadmap/health-core/library/reading';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import Library, { LibraryReader } from './LibraryReader';
import { LibraryRoute } from './LibraryRoute';
import { ReadingBlocks } from './ReadingBlocks';
import { LibrarySources } from './LibrarySources';

afterEach(cleanup);

function words(block: LibraryBlock): string {
  switch (block.kind) {
    case 'view': return block.label + block.paragraphs.join('');
    case 'steps': case 'bullets': return block.items.join('');
    default: return block.text;
  }
}

it('US-79 AC19: all fifteen pages keep the exact ordered words, layout and folded sources', () => {
  expect(LIBRARY_PAGES).toHaveLength(15);
  for (const page of LIBRARY_PAGES) {
    const { sections } = libraryReading(page.id)!;
    const view = render(<LibraryReader id={page.id}/>);
    const body = sections.map(s => s.heading + s.pieces.flatMap(pieceBlocks).map(words).join('')).join('');
    const sources = page.sources.map(s => s.label).join('');
    expect(view.container.textContent).toBe(page.group + page.title + page.summary + body + libraryLabels.sources + sources);
    expect(view.container.querySelector('details')!.open).toBe(false);
    fireEvent.click(view.container.querySelector('summary')!);
    expect(view.container.querySelector('details')!.open).toBe(true);
    expect([...view.container.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(page.sources.map(s => s.url));
    sections.forEach((section, index) => {
      const el = view.container.querySelectorAll('section')[index];
      expect(el.classList.contains('hr-urgent')).toBe(!!section.urgent);
      for (const piece of section.pieces) {
        switch (piece.kind) {
          case 'list':
            expect(el.querySelector(piece.ordered ? 'ol' : 'ul')).toBeTruthy();
            if (piece.items[0].label) expect(el.querySelector('li strong')).toBeTruthy();
            break;
          case 'view': expect(el.querySelector('aside strong')?.textContent).toBe(piece.label); break;
          case 'note': expect(el.querySelector('[role=note]')).toBeTruthy(); break;
          case 'prose': case 'paragraph':
            for (const text of piece.kind === 'prose' ? piece.runs : [piece.text]) {
              expect([...el.querySelectorAll('p')].map(p => p.textContent)).toContain(text);
            }
        }
      }
    });
    view.unmount();
  }
});

it('an unknown piece restores the entire original page in its original order', () => {
  const page = LIBRARY_PAGES.find(p => p.id === 'weight-waist')!;
  const { sections } = libraryReading(page.id)!;
  sections.push({ heading: 'Other', pieces: [{ kind: 'future' } as unknown as ReadingPiece] });
  const view = render(<ReadingBlocks page={page} sections={sections}/>);
  expect(view.container.textContent).toBe(page.sections.map(s => s.heading + s.blocks.map(words).join('')).join(''));
});

it('a missing page still offers Back', async () => {
  const back = vi.fn();
  const view = render(<LibraryRoute destination={{ kind: 'reading', id: 'missing' }} open={vi.fn()} back={back}/>);
  expect(await view.findByRole('heading', { name: libraryLabels.unavailable })).toBe(document.activeElement);
  fireEvent.click(view.getByRole('button', { name: libraryLabels.back }));
  expect(back).toHaveBeenCalledOnce();
});

it('keeps every label as text and links only HTTPS, without an opener or referrer', () => {
  const urls = ['javascript:alert(0)', 'http://example.org', '/local', 'https://example.org'];
  const view = render(<LibrarySources sources={urls.map(url => ({ label: '<b>', url }))}/>);
  fireEvent.click(view.container.querySelector('summary')!);
  expect(view.container.querySelector('b')).toBeNull();
  expect(view.container.querySelectorAll('li')).toHaveLength(4);
  const link = view.getByRole('link') as HTMLAnchorElement;
  expect([link.getAttribute('href'), link.target, link.rel]).toEqual([urls[3], '_blank', 'noopener noreferrer']);
});

it('offers About only for catalogue matches and passes the actual pressed button', () => {
  const open = vi.fn();
  const view = render(<Library destination={{ kind: 'about', metric: 'unknown' }} open={open}/>);
  expect(view.container.childElementCount).toBe(0);
  const page = LIBRARY_PAGES.find(p => p.id === 'blood-pressure')!;
  view.rerender(<Library destination={{ kind: 'about', metric: 'blood_pressure' }} open={open}/>);
  const button = view.getByRole('button', { name: libraryLabels.about + ' ' + page.title });
  fireEvent.click(button);
  expect(open).toHaveBeenCalledWith(page.id, button);
});
