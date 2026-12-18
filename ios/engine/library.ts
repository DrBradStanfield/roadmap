// The reference library's doors (US-77): static pages, the same for every reader. None takes
// a record or any value of the reader's: the index and each page come from health-core's
// library data as they are, in its fixed order, and a measure's "About" page is looked up by
// the measure's key alone, whatever its value.
import { checkArgs } from './contract';
import { libraryIndex, libraryPageOf, aboutPage } from '../../packages/health-core/src/library/catalogue';

// The doors (entry.ts re-exports them).

/** The library's groups and each page's title and summary, in its fixed order, as JSON. */
export function libraryIndexJson(): string {
  checkArgs('libraryIndexJson', arguments);
  return JSON.stringify(libraryIndex());
}

/** One library page, whole, as JSON: `null` for an id the library does not hold. */
export function libraryPageJson(id: string): string {
  checkArgs('libraryPageJson', arguments);
  return JSON.stringify(libraryPageOf(id));
}

/** A measure's "About" page by the measure's key, `{id, title}` or `null`, as JSON: the same for every
 *  reader, whatever the value. */
export function aboutPageFor(metricKey: string): string {
  checkArgs('aboutPageFor', arguments);
  return JSON.stringify(aboutPage(metricKey));
}
