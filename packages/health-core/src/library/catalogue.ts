import { LIBRARY_GROUPS, LIBRARY_PAGES, libraryPage, type LibraryGroup, type LibraryPageId } from './index';

export interface LibraryIndex {
  groups: Array<{
    title: LibraryGroup;
    pages: Array<{ id: LibraryPageId; title: string; summary: string }>;
  }>;
}

/** Every page by group, in the library's order: groups as LIBRARY_GROUPS lists them, pages as LIBRARY_PAGES does. */
export function libraryIndex(): LibraryIndex {
  return {
    groups: LIBRARY_GROUPS.map((title) => ({
      title,
      pages: LIBRARY_PAGES.filter((page) => page.group === title)
        .map(({ id, title: pageTitle, summary }) => ({ id, title: pageTitle, summary })),
    })),
  };
}

/** The page with `id`, whole; null for an id the library does not hold. */
export function libraryPageOf(id: string) {
  return libraryPage(id) ?? null;
}

export { aboutPage, guideLink } from './links';
