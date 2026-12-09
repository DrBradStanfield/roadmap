// The reference library's doors (US-77): static pages, the same for every reader. None takes
// a record or any value of the reader's: the index and each page come from health-core's
// library data as they are, in its fixed order, and a measure's "About" page is looked up by
// the measure's key alone, whatever its value.
import { ABOUT_PAGE_FOR_METRIC, LIBRARY_GROUPS, LIBRARY_PAGES, libraryPage, type LibraryGroup, type LibraryPageId } from '../../packages/health-core/src/library';

export interface LibraryIndex {
  groups: Array<{
    title: LibraryGroup;
    pages: Array<{ id: LibraryPageId; title: string; summary: string; draft: boolean }>;
  }>;
}

/** Every page by group, in the library's order: groups as LIBRARY_GROUPS lists them, pages as LIBRARY_PAGES does. */
export function libraryIndex(): LibraryIndex {
  return {
    groups: LIBRARY_GROUPS.map((title) => ({
      title,
      pages: LIBRARY_PAGES.filter((page) => page.group === title)
        .map(({ id, title: pageTitle, summary, draft }) => ({ id, title: pageTitle, summary, draft })),
    })),
  };
}

/** The page with `id`, whole; null for an id the library does not hold. */
export function libraryPageOf(id: string) {
  return libraryPage(id) ?? null;
}

/** A measure's "About" page: its id and title, or null when the measure has none. */
export function aboutPage(metricKey: string): { id: LibraryPageId; title: string } | null {
  const id = Object.prototype.hasOwnProperty.call(ABOUT_PAGE_FOR_METRIC, metricKey) ? ABOUT_PAGE_FOR_METRIC[metricKey] : undefined;
  const page = id ? libraryPage(id) : undefined;
  return page ? { id: page.id, title: page.title } : null;
}
