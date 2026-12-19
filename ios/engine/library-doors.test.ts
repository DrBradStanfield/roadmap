/**
 * US-77: the library's doors. Static data only: the index lists every page once, by group in the library's
 * order, with each page's summary; a page comes back whole, as the data gives it; an "About" link depends on
 * the measure's key alone. No door takes a record.
 */
import { describe, expect, it } from 'vitest';
import { ABOUT_PAGE_FOR_METRIC, LIBRARY_GROUPS, LIBRARY_PAGES } from '../../packages/health-core/src/library';
import { aboutPageFor, guideLinkFor, libraryIndexJson, libraryPageJson, libraryReadingJson } from './entry';
import { libraryReading } from '../../packages/health-core/src/library/reading';
import { LIBRARY_READING } from './contract-library-reading';
import { OPTIONAL_DOORS } from './contract-optional-doors';
import { DOORS } from './contract';
import SCHEMA from './contract.schema.json';

describe('US-77: library doors', () => {
  it('the index lists every page once, grouped in the library order, with title and summary', () => {
    const index = JSON.parse(libraryIndexJson());
    expect(index.groups.map((g: { title: string }) => g.title)).toEqual([...LIBRARY_GROUPS]);
    const listed = index.groups.flatMap((g: { pages: Array<{ id: string }> }) => g.pages);
    expect(listed.map((p: { id: string }) => p.id)).toEqual(LIBRARY_PAGES.map((p) => p.id));
    expect(listed[0]).toEqual({ id: LIBRARY_PAGES[0].id, title: LIBRARY_PAGES[0].title, summary: LIBRARY_PAGES[0].summary });
    for (const group of index.groups) {
      for (const page of group.pages) expect(LIBRARY_PAGES.find((p) => p.id === page.id)!.group).toBe(group.title);
    }
  });

  it('the screening group holds the screening pages', () => {
    const screening = JSON.parse(libraryIndexJson()).groups.find((g: { title: string }) => g.title === 'Screening');
    expect(screening.pages.map((p: { id: string }) => p.id)).toEqual(LIBRARY_PAGES.filter((p) => p.group === 'Screening').map((p) => p.id));
    expect(screening.pages.length).toBeGreaterThan(0);
  });

  it('a page comes back whole, exactly as the data gives it; an unknown id is null', () => {
    for (const page of LIBRARY_PAGES) expect(JSON.parse(libraryPageJson(page.id))).toEqual(JSON.parse(JSON.stringify(page)));
    expect(JSON.parse(libraryPageJson('no-such-page'))).toBeNull();
    expect(JSON.parse(libraryPageJson('__proto__'))).toBeNull();
  });

  it('an About link names its page by the measure key alone; a measure with no page, or an inherited key, gives null', () => {
    expect(JSON.parse(aboutPageFor('apob'))).toEqual({ id: 'cholesterol-apob', title: 'Cholesterol and ApoB', label: 'About Cholesterol and ApoB' });
    for (const [key, id] of Object.entries(ABOUT_PAGE_FOR_METRIC)) expect(JSON.parse(aboutPageFor(key)).id).toBe(id);
    expect(JSON.parse(aboutPageFor('steps'))).toBeNull();
    expect(JSON.parse(aboutPageFor('toString'))).toBeNull();
  });

  it('US-77 AC34: a page reads as health-core groups it; an unknown id is null; the door is optional and takes an id', () => {
    for (const page of LIBRARY_PAGES) expect(JSON.parse(libraryReadingJson(page.id))).toEqual(JSON.parse(JSON.stringify(libraryReading(page.id))));
    expect(JSON.parse(libraryReadingJson('no-such-page'))).toBeNull();
    expect(OPTIONAL_DOORS.libraryReadingJson.args.map(([name]) => name)).toEqual(['id']);
    expect(OPTIONAL_DOORS.libraryReadingJson.optionalDoor).toBe(true);
  });

  it('US-77 AC44: a guide in context is health-core guideLink through an optional door that takes a place and a key', () => {
    expect(JSON.parse(guideLinkFor('question', 'protein'))).toEqual({ id: 'protein', title: 'Protein', label: 'Read the full guide' });
    expect(JSON.parse(guideLinkFor('value', 'blood_pressure')).id).toBe('urgent-care');
    expect(JSON.parse(guideLinkFor('record', 'export')).id).toBe('questions-for-doctor');
    expect(JSON.parse(guideLinkFor('value', 'apob'))).toBeNull();
    expect(OPTIONAL_DOORS.guideLinkFor.args.map(([name]) => name)).toEqual(['place', 'key']);
    expect(OPTIONAL_DOORS.guideLinkFor.optionalDoor).toBe(true);
  });

  it('US-77 AC35 accepts readings before and after the optional fields, with an open list layout', () => {
    const list = { kind: 'list', ordered: false, items: [{ label: 'A:', text: ' B' }] };
    const old = { sections: [{ heading: 'H', pieces: [list] }] };
    expect(LIBRARY_READING.parse(old)).toEqual(old);
    // The engine sends only known layouts; the generated readers take an unknown one (LibraryReadingTests).
    expect(SCHEMA.types.LibraryListLayout).toMatchObject({ type: 'enum', open: true });
    for (const page of LIBRARY_PAGES) {
      const reading = libraryReading(page.id);
      expect(reading, page.id).not.toBeNull();
      expect(LIBRARY_READING.parse(reading)).toEqual(reading);
    }
  });

  it('the doors take no record: their contract arguments are an id or a key, or none', () => {
    expect(DOORS.libraryIndexJson.args).toEqual([]);
    expect(DOORS.libraryPageJson.args.map(([name]) => name)).toEqual(['id']);
    expect(DOORS.aboutPageFor.args.map(([name]) => name)).toEqual(['metricKey']);
  });
});
