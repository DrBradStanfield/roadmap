// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { LIBRARY_PAGES, type LibraryBlock } from '@roadmap/health-core/library/index';
import { libraryReading, pieceBlocks } from '@roadmap/health-core/library/reading';
import { libraryLabels } from '@roadmap/health-core/library/labels';
import { ReadingBlocks } from './ReadingBlocks';
import { LibraryReader } from './LibraryReader';
import { LibraryRoute } from './LibraryRoute';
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
    expect(view.getByRole('heading', { level: 3 }).textContent).toBe(page.title);
    expect(view.container.querySelector('.hr-group')?.textContent).toBe(page.group);
    const body = sections.map(s => s.heading + s.pieces.flatMap(pieceBlocks).map(words).join('')).join('');
    const sources = page.sources.map(s => s.label).join('');
    const content = view.container.cloneNode(true) as HTMLElement;
    content.querySelectorAll('[aria-hidden=true]').forEach(el => el.remove());
    expect(content.textContent).toBe(page.group + page.title + page.summary + body + libraryLabels.sources + sources);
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
          case 'view':
            expect(el.querySelector('aside strong span[aria-hidden=true]')?.textContent).toBe('“');
            expect(el.querySelector('aside strong')?.lastChild?.textContent).toBe(piece.label);
            break;
          case 'note': expect(el.querySelector('[role=note] span[aria-hidden=true]')?.textContent?.trim()).toBe('ⓘ'); break;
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

it('a missing page still offers Back', async () => {
  const back = vi.fn();
  const view = render(<LibraryRoute destination={{ kind: 'reading', id: 'missing' }} open={vi.fn()} back={back}/>);
  expect(await view.findByRole('heading', { name: libraryLabels.unavailable })).toBe(document.activeElement);
  const button = view.getByRole('button', { name: '‹ Back' });
  expect(button.classList.contains('md-back')).toBe(true);
  fireEvent.click(button);
  expect(back).toHaveBeenCalledOnce();
  view.unmount();
  const again = render(<LibraryRoute destination={{ kind: 'guides' }} open={vi.fn()} back={back}/>);
  expect(again.getByRole('heading', { name: libraryLabels.guides })).toBe(document.activeElement);
});

it('keeps every label as text and links only HTTPS, without an opener or referrer', () => {
  const allowed = ['https://example.org', 'HtTpS://example.org', ' https://example.org '];
  const urls = ['javascript:alert(0)', 'http://example.org', '/local', 'data:text/plain,x', '//x', 'jav\tascript:', ...allowed];
  const view = render(<LibrarySources fold sources={urls.map(url => ({ label: '<b>', url }))}/>);
  fireEvent.click(view.container.querySelector('summary')!);
  expect(view.container.querySelector('b')).toBeNull();
  expect(view.container.querySelectorAll('li')).toHaveLength(urls.length);
  const links = view.getAllByRole('link') as HTMLAnchorElement[];
  expect(links.map(a => [a.getAttribute('href'), a.target, a.rel]))
    .toEqual(allowed.map(url => [url, '_blank', 'noopener noreferrer']));
});

it.each([true, false])('US-77 AC35 follows labelColumn=%s for the same words', labelColumn => {
  const item = { label: 'A:', text: 'B', whole: 'A: B' };
  const view = render(<ReadingBlocks sections={[{ heading: 'H', pieces: [
    { kind: 'list', layout: 'rows', ordered: false, labelColumn, items: [item, item] },
  ] }]}/>);
  expect(view.getByRole('list').classList.contains('hr-columns')).toBe(labelColumn);
  expect(view.getAllByRole('listitem', { name: item.whole })).toHaveLength(2);
});

it('draws nothing for a page without sources', () => {
  expect(render(<LibrarySources fold sources={[]}/>).container.innerHTML).toBe('');
});
