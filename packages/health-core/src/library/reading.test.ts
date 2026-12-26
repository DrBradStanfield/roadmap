/**
 * US-77 AC34: how a library page reads. Every page's words reach the reading whole and in order (pieces joined back
 * equal the page's blocks character for character), the grouping rules, and the presentation table against the
 * live pages, so a renamed or removed heading fails here rather than silently losing its drawing.
 */
import { describe, expect, it } from 'vitest';
import { aboutPage, ABOUT_PAGE_FOR_METRIC } from './links';
import { LIBRARY_PAGES } from './index';
import {
  LABEL_MAX, LIBRARY_PRESENTATION, RUN, labelled, libraryReading, pieces, readingOf, runs, sentences,
} from './reading';
import type { LibraryBlock } from './types';

describe('US-77 AC34: every page reads whole and in order', () => {
  it('each section groups back into exactly its blocks, character for character, on all 14 pages', () => {
    expect(LIBRARY_PAGES).toHaveLength(14);
    for (const page of LIBRARY_PAGES) {
      const read = readingOf(page);
      expect(read.map((s) => s.heading).sort()).toEqual(page.sections.map((s) => s.heading).sort());
      for (const section of read) {
        const source = page.sections.find((s) => s.heading === section.heading)!;
        const blocks = [...source.blocks];
        for (const piece of section.pieces) {
          if (piece.kind === 'list') {
            if (piece.lead !== undefined) expect(blocks.shift()).toStrictEqual({ kind: 'paragraph', text: piece.lead });
            expect(blocks.shift()).toStrictEqual({ kind: piece.ordered ? 'steps' : 'bullets', items: piece.items.map(i => i.whole) });
          } else if (piece.kind === 'prose') {
            expect(blocks.shift()).toStrictEqual({ kind: 'paragraph', text: piece.runs.join('') });
          } else expect(piece).toStrictEqual(blocks.shift());
        }
        expect(blocks).toHaveLength(0);
      }
    }
  });

  it('keeps the page order but for the one lead section, which comes first', () => {
    for (const page of LIBRARY_PAGES) {
      const lead = LIBRARY_PRESENTATION[page.id]?.lead;
      const expected = page.sections.map((s) => s.heading);
      if (lead) expected.unshift(...expected.splice(expected.indexOf(lead), 1));
      expect(readingOf(page).map((s) => s.heading), page.id).toEqual(expected);
    }
    expect(readingOf(LIBRARY_PAGES.find((p) => p.id === 'weight-waist')!)[0].heading).toBe('Measuring your waist');
  });

  it('serves a page by id, and null for an id the library does not hold', () => {
    expect(libraryReading('protein')?.sections.map((s) => s.heading)).toEqual(['Why it matters', 'Where to find it', "Dr Brad's amount"]);
    expect(libraryReading('no-such-page')).toBeNull();
    expect(libraryReading('__proto__')).toBeNull();
  });
});

describe('US-77 AC34: the presentation matches the live pages', () => {
  it('every heading a page presentation names is on that page (all four pages)', () => {
    expect(Object.keys(LIBRARY_PRESENTATION).sort()).toEqual(['blood-pressure', 'cholesterol-apob', 'urgent-care', 'weight-waist']);
    for (const [id, shown] of Object.entries(LIBRARY_PRESENTATION)) {
      const headings = LIBRARY_PAGES.find((p) => p.id === id)!.sections.map((s) => s.heading);
      for (const named of [shown!.lead, ...Object.keys(shown!.figures ?? {}), ...(shown!.urgent ?? [])].filter(Boolean)) {
        expect(headings, `${id}: "${named}"`).toContain(named);
      }
    }
  });

  it('places each drawing and the urgent ground where the table says, and nothing elsewhere', () => {
    const marks = LIBRARY_PAGES.flatMap((page) => readingOf(page).filter((s) => s.figure || s.urgent)
      .map((s) => [page.id, s.heading, s.figure ?? null, s.figurePlace ?? null, s.urgent ?? null]));
    expect(marks).toEqual([
      ['cholesterol-apob', 'What it is', 'apobParticles', 'after', null],
      ['blood-pressure', 'Measuring at home', 'bloodPressureCuff', 'leads', null],
      ['weight-waist', 'Measuring your waist', 'waistMeasuring', 'leads', null],
      ['weight-waist', 'What it is', 'waistHeight', 'after', null],
      ['urgent-care', 'Call your emergency number now', null, null, true],
    ]);
  });

  // US-77 AC43: the answer says which steps go with the play, so no client derives it.
  it('ties only the waist measuring steps to their play, and says so on every list in a drawing\'s section', () => {
    const words = LIBRARY_PAGES.flatMap((page) => readingOf(page).flatMap((s) => s.pieces
      .filter((p) => p.kind === 'list' && (s.figure !== undefined || p.tiesFigure !== undefined))
      .map((p) => [page.id, s.heading, s.figure ?? null, p.kind === 'list' ? p.tiesFigure ?? null : null])));
    expect(words.filter(([, , , tied]) => tied === true)).toEqual([['weight-waist', 'Measuring your waist', 'waistMeasuring', true]]);
    expect(words.every(([, , figure, tied]) => figure !== null && typeof tied === 'boolean')).toBe(true);
    expect(words.length).toBeGreaterThan(1);
  });

  it('labels rows only in the lists whose every item opens with one band (the LDL and BMI lists stay plain)', () => {
    const rows = LIBRARY_PAGES.flatMap((page) => readingOf(page).flatMap((s) => s.pieces
      .filter((p) => p.kind === 'list' && p.items.every((i) => i.label !== undefined))
      .map(() => `${page.id} · ${s.heading}`)));
    expect(rows).toEqual([
      'lpa · Testing', 'blood-pressure · The ranges', 'blood-sugar · The ranges', 'kidney-function · The ranges',
      'screening-breast · What guidelines recommend', 'screening-cervical · What guidelines recommend',
    ]);
  });
});

describe('US-77 AC34: the grouping rules', () => {
  it('splits sentences only at real ends, each keeping the space after it', () => {
    const table: Array<[string, string[]]> = [
      ['One. Two.', ['One. ', 'Two.']],
      ['Take 0.8 mg daily. Then stop.', ['Take 0.8 mg daily. ', 'Then stop.']],
      ['Ask Dr. Smith first. Then rest.', ['Ask Dr. Smith first. ', 'Then rest.']],
      ['Foods, e.g. Beans, help. More.', ['Foods, e.g. Beans, help. ', 'More.']],
      ['It ends. lower case goes on.', ['It ends. lower case goes on.']],
      ['Class I. 35 to 39.9 is II.', ['Class I. ', '35 to 39.9 is II.']],
      ['A stop (and more.) Then.', ['A stop (and more.) ', 'Then.']],
      ['Two  spaces. Kept.', ['Two  spaces. ', 'Kept.']],
    ];
    for (const [text, expected] of table) {
      expect(sentences(text), text).toEqual(expected);
      expect(sentences(text).join('')).toBe(text);
    }
  });

  it('runs a paragraph over twice the run length, a run ending once it reaches the length with half a run left', () => {
    const sentence = (n: number) => `${'Word '.repeat(n).trim()}.`;
    const short = `${sentence(20)} ${sentence(20)}`;
    expect(short.length).toBeLessThanOrEqual(2 * RUN);
    expect(runs(short)).toEqual([short]);
    const long = [sentence(20), sentence(20), sentence(20), sentence(20), sentence(5)].join(' ');
    const split = runs(long);
    expect(split.join('')).toBe(long);
    expect(split.length).toBeGreaterThan(1);
    for (const run of split.slice(0, -1)) expect(run.length).toBeGreaterThanOrEqual(RUN);
    // UTF-16 units, as the iPhone and the web both count them.
    expect(runs('é'.repeat(2 * RUN))).toHaveLength(1);
  });

  it('sets a label apart only when it is short, whole and the only band in its item', () => {
    expect(labelled('Stage 1: 130 to 139 / 80 to 89.')).toEqual({ label: 'Stage 1:', text: '130 to 139 / 80 to 89.', whole: 'Stage 1: 130 to 139 / 80 to 89.' });
    expect(labelled('No colon here.')).toBeUndefined();
    expect(labelled(`${'x'.repeat(LABEL_MAX)}: too long a label.`)).toBeUndefined();
    expect(labelled('A sentence. Then a colon: here.')).toBeUndefined();
    expect(labelled('Odd:spacing.')).toBeUndefined();
    expect(labelled('30 to 34.9: obesity range, class I. 35 to 39.9: class II. 40 or more: class III.')).toBeUndefined();
    expect(labelled('From 3.36 mmol/L (130 mg/dL): borderline. From 4.14 mmol/L (160 mg/dL): high.')).toBeUndefined();
    expect(labelled('Under 50: x. 50 or older: y.')).toBeUndefined();
    expect(labelled('Elevated: 120 to 129 / below 80.')).toEqual({ label: 'Elevated:', text: '120 to 129 / below 80.', whole: 'Elevated: 120 to 129 / below 80.' });
    expect(pieces([{ kind: 'bullets', items: ['Under 50: x. 50 or older: y.', 'Over 70: z.'] }])[0])
      .toEqual({ kind: 'list', ordered: false, layout: 'bullets', items: [{ text: 'Under 50: x. 50 or older: y.', whole: 'Under 50: x. 50 or older: y.' }, { text: 'Over 70: z.', whole: 'Over 70: z.' }] });
  });

  it('keeps the BMI ranges a plain list: one item holds three bands', () => {
    const bmi = LIBRARY_PAGES.find((p) => p.id === 'weight-waist')!.sections.find((s) => s.heading === 'Ranges for BMI')!;
    const [list] = pieces(bmi.blocks);
    expect(list.kind).toBe('list');
    if (list.kind === 'list') expect(list.items.every((i) => i.label === undefined)).toBe(true);
  });

  it('keeps a lead line with its list, a mixed list plain, and a colon line with nothing after it as it is', () => {
    const lead: LibraryBlock = { kind: 'paragraph', text: 'The ranges:' };
    const bands: LibraryBlock = { kind: 'bullets', items: ['Elevated: 120 to 129.', 'Stage 1: 130 to 139.'] };
    expect(pieces([lead, bands])).toEqual([{ kind: 'list', lead: 'The ranges:', ordered: false, layout: 'rows', labelColumn: true,
      items: [{ label: 'Elevated:', text: '120 to 129.', whole: 'Elevated: 120 to 129.' }, { label: 'Stage 1:', text: '130 to 139.', whole: 'Stage 1: 130 to 139.' }] }]);
    const mixed: LibraryBlock = { kind: 'bullets', items: ['Legumes: beans.', 'Tofu and edamame.'] };
    expect(pieces([mixed])).toEqual([{ kind: 'list', ordered: false, layout: 'bullets', items: [{ text: 'Legumes: beans.', whole: 'Legumes: beans.' }, { text: 'Tofu and edamame.', whole: 'Tofu and edamame.' }] }]);
    const steps: LibraryBlock = { kind: 'steps', items: ['Find: the ribs.', 'Wrap: the tape.'] };
    expect(pieces([steps])).toEqual([{ kind: 'list', ordered: true, layout: 'steps', items: [{ text: 'Find: the ribs.', whole: 'Find: the ribs.' }, { text: 'Wrap: the tape.', whole: 'Wrap: the tape.' }] }]);
    const note: LibraryBlock = { kind: 'note', text: 'N' };
    expect(pieces([lead, note])).toEqual([lead, note]);
  });
});

describe('US-77 AC35 shared reading rules', () => {
  it('gives every page sources to fold and each list its layout and exact words', () => {
    for (const page of LIBRARY_PAGES) {
      expect(page.sources.length).toBeGreaterThan(0);
      const reading = libraryReading(page.id)!;
      expect(reading.foldSources).toBe(true);
      for (const piece of reading.sections.flatMap(section => section.pieces)) {
        if (piece.kind !== 'list') continue;
        const rows = piece.items.length > 1 && piece.items.every(item => item.label !== undefined);
        expect(piece.layout).toBe(piece.ordered ? 'steps' : rows ? 'rows' : 'bullets');
        expect(piece.labelColumn).toBe(rows ? piece.items.every(item => [...item.label!].length <= 12) : undefined);
        for (const { label, text, whole } of piece.items) {
          expect(whole).toBe(label ? label + ' ' + text : text);
        }
      }
    }
  });

  it('counts the colon and keeps combined characters together at the column limit', () => {
    for (const length of [11, 12]) {
      const [list] = pieces([{ kind: 'bullets', items: [`${'e\u0301'.repeat(length)}:  X`, 'B: Y'] }]);
      expect(list).toMatchObject({ layout: 'rows', labelColumn: length === 11 });
      if (list.kind === 'list') expect(list.items[0].text).toBe(' X');
    }
  });

  it('names each About link from the page title', () => {
    for (const [key, id] of Object.entries(ABOUT_PAGE_FOR_METRIC)) {
      expect(aboutPage(key)?.label).toBe('About ' + LIBRARY_PAGES.find(page => page.id === id)!.title);
    }
  });
});
