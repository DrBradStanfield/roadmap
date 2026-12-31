import { LIBRARY_GROUPS, LIBRARY_PAGES, libraryPage, type LibraryGroup, type LibraryPageId } from './index';

export interface LibraryIndex {
  groups: Array<{
    title: LibraryGroup;
    pages: Array<{ id: LibraryPageId; title: string; summary: string }>;
  }>;
}

export function libraryIndex(): LibraryIndex {
  return {
    groups: LIBRARY_GROUPS.map((title) => ({
      title,
      pages: LIBRARY_PAGES.filter((page) => page.group === title)
        .map(({ id, title: pageTitle, summary }) => ({ id, title: pageTitle, summary })),
    })),
  };
}

export function libraryPageOf(id: string) {
  return libraryPage(id) ?? null;
}

export { aboutPage, guideLink } from './links';
