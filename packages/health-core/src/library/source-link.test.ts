import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { isSourceLink } from './source-link';
import { LIBRARY_PAGES } from './index';
import { QUESTION_CARDS } from './question-cards';

// US-77 AC43: one rule for which sources open as links; the iPhone replays the same rows (LibraryModelsTests).
type Row = { url: string; link: boolean; name: string };
const rows: Row[] = JSON.parse(readFileSync(new URL('../__fixtures__/library-source-link-cases.json', import.meta.url), 'utf8'));

it.each(rows)('US-77 AC43 $name', ({ url, link }) => {
  expect(isSourceLink(url)).toBe(link);
});

it('US-77 AC43 links every source the guides and question cards cite', () => {
  const urls = [...LIBRARY_PAGES.flatMap(page => page.sources), ...QUESTION_CARDS.flatMap(card => card.sources)].map(s => s.url);
  expect(urls.length).toBeGreaterThan(100);
  expect(urls.filter(url => !isSourceLink(url))).toEqual([]);
});
