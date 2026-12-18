/// <reference lib="es2022.intl" />
/**
 * How a library page reads (US-77 AC34): the grouping of each section's words for the eye and the page's
 * presentation (which section comes first, which carries a drawing and where, which is urgent), decided once here
 * for every client. Presentation only: every piece gives back the exact words it was made from (`pieceBlocks`), in
 * order, and nothing here reads a record. The iPhone draws this answer (`libraryReadingJson`); as does the web.
 */
import { libraryPage } from './index';
import type { LibraryBlock, LibraryPage, LibraryPageId } from './types';

/** Words a full stop ends inside a sentence: "e.g. Tretinoin", "Dr. Smith", "et al. 2024". */
const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|approx|al|Dr|Mr|Mrs|Ms)\.$/i;
/** A sentence's end: a stop, any closing quote or bracket, then space before a capital, a digit or an opening mark. */
const END = /[.!?]["'”’)\]]*\s+(?=["'“‘([]?[A-Z0-9])/g;

/**
 * `text` as its sentences in order, each with the space after it, so they join back to `text` exactly. A stop inside
 * a number ("0.8 mg") or before a small letter never ends one, nor one after an abbreviation. The one splitter for
 * library pages, exported for any other caller.
 */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const match of text.matchAll(END)) {
    const stop = match.index + 1;
    if (ABBREVIATION.test(text.slice(start, stop))) continue;
    const end = match.index + match[0].length;
    out.push(text.slice(start, end));
    start = end;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/**
 * The run length, in UTF-16 units: a paragraph longer than twice this shows as runs of whole sentences, a run ending
 * once it reaches this length if at least half of it is left for the next.
 */
export const RUN = 160;

/** A paragraph as runs of whole sentences that join back to it exactly; a short one as itself. */
export function runs(text: string): string[] {
  if (text.length <= 2 * RUN) return [text];
  const out: string[] = [];
  let current = '';
  let left = text.length;
  for (const sentence of sentences(text)) {
    current += sentence;
    left -= sentence.length;
    if (current.length >= RUN && left >= RUN / 2) {
      out.push(current);
      current = '';
    }
  }
  if (current) out.push(current);
  return out;
}

/** A list item: its words, with the short label they open with set apart when the list reads as labelled rows. */
export interface ReadingItem {
  /** The label, its colon included ("Stage 1:"). The separator space stays in whole. */
  readonly label?: string;
  readonly text: string;
  readonly whole: string;
}

/** One piece of a section as the eye takes it. A short paragraph, Dr Brad's view and a note are their blocks as they
 *  are; a long paragraph comes as prose. A client that meets a kind it does not know draws the page's plain blocks. */
export type ReadingPiece =
  /** A long paragraph, in runs of whole sentences that join back to it exactly. */
  | { readonly kind: 'prose'; readonly runs: readonly string[] }
  /** Bullets or steps, with the short line that introduces them; items carry labels when every one has one. */
  | { readonly kind: 'list'; readonly lead?: string; readonly ordered: boolean; readonly items: readonly ReadingItem[];
      readonly layout: 'steps' | 'rows' | 'bullets'; readonly labelColumn?: boolean }
  | Extract<LibraryBlock, { kind: 'paragraph' | 'view' | 'note' }>;

/** A label is at most this long, in UTF-16 units. */
export const LABEL_MAX = 40;
/** Count displayed characters like Swift String.count, including the colon. */
export const LABEL_COLUMN_MAX = 12;
const characters = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : undefined;

/** Whether an item's text after its label holds another label: a ": " after a sentence end ("class I. 35 to 39.9: ",
 *  "borderline. From 4.14 mmol/L: "). Such an item holds several bands, so its list reads as a plain list, never as
 *  one label over several. */
const holdsAnotherLabel = (text: string) => {
  const stop = text.indexOf('. ');
  return stop >= 0 && text.indexOf(': ', stop) >= 0;
};

/** The item with its opening label set apart, or undefined when it opens with none a row can show. */
export function labelled(item: string): Required<ReadingItem> | undefined {
  const colon = item.indexOf(':');
  if (colon < 1) return undefined;
  const label = item.slice(0, colon + 1);
  const text = item.slice(colon + 1);
  if (label.length > LABEL_MAX || label.includes('. ') || !text.startsWith(' ') || text.length < 2 || holdsAnotherLabel(text)) return undefined;
  return { label, text: text.slice(1), whole: item };
}

/** A short line ending in a colon introduces the list after it. */
const LEAD_MAX = 80;
const isLead = (block: LibraryBlock | undefined): block is { kind: 'paragraph'; text: string } =>
  block?.kind === 'paragraph' && block.text.endsWith(':') && block.text.length <= LEAD_MAX;

function listPiece(lead: string | undefined, block: { kind: 'bullets' | 'steps'; items: readonly string[] }): ReadingPiece {
  const rows = block.kind === 'bullets' && block.items.length > 1 ? block.items.map(labelled) : [];
  const list = { kind: 'list', ...(lead === undefined ? {} : { lead }), ordered: block.kind === 'steps' } as const;
  if (rows.length && rows.every(item => item !== undefined)) {
    const labelColumn = rows.every(({ label }) => [...(characters?.segment(label) ?? label)].length <= LABEL_COLUMN_MAX);
    return { ...list, layout: 'rows', labelColumn, items: rows };
  }
  return { ...list, layout: block.kind, items: block.items.map(text => ({ text, whole: text })) };
}

/** A section's blocks as pieces, in order. */
export function pieces(blocks: readonly LibraryBlock[]): ReadingPiece[] {
  const out: ReadingPiece[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const next = blocks[i + 1];
    if (isLead(block) && (next?.kind === 'bullets' || next?.kind === 'steps')) {
      out.push(listPiece(block.text, next));
      i++;
    } else if (block.kind === 'bullets' || block.kind === 'steps') {
      out.push(listPiece(undefined, block));
    } else {
      const split = block.kind === 'paragraph' ? runs(block.text) : [];
      out.push(split.length > 1 ? { kind: 'prose', runs: split } : block);
    }
  }
  return out;
}

/** The blocks a piece was made from, exactly. */
export function pieceBlocks(piece: ReadingPiece): LibraryBlock[] {
  switch (piece.kind) {
    case 'prose': return [{ kind: 'paragraph', text: piece.runs.join('') }];
    case 'paragraph': case 'view': case 'note': return [piece];
    case 'list': {
      const items = piece.items.map((item) => item.whole);
      const list: LibraryBlock = piece.ordered ? { kind: 'steps', items } : { kind: 'bullets', items };
      return piece.lead === undefined ? [list] : [{ kind: 'paragraph', text: piece.lead }, list];
    }
  }
}

/** A drawing a section can carry; each client draws its own. */
export type LibraryFigure = 'waistMeasuring' | 'waistHeight' | 'bloodPressureCuff' | 'apobParticles';
/** Above the section's words ("leads") or after them. */
export type FigurePlace = 'leads' | 'after';

interface PagePresentation {
  /** The section read first, straight after the summary. */
  readonly lead?: string;
  /** Each drawing, by the heading of its section. */
  readonly figures?: Readonly<Record<string, { readonly figure: LibraryFigure; readonly place: FigurePlace }>>;
  /** Sections to act on at once, drawn on the urgent tone's ground, by heading. */
  readonly urgent?: readonly string[];
}

/** The pages with more than the plain template (2026-12-18). A heading named here must be on its page: reading.test.ts
 *  fails when one is renamed or removed, so no drawing goes silently. */
export const LIBRARY_PRESENTATION: Readonly<Partial<Record<LibraryPageId, PagePresentation>>> = {
  'weight-waist': {
    lead: 'Measuring your waist',
    figures: {
      'Measuring your waist': { figure: 'waistMeasuring', place: 'leads' },
      'What it is': { figure: 'waistHeight', place: 'after' },
    },
  },
  'blood-pressure': { figures: { 'Measuring at home': { figure: 'bloodPressureCuff', place: 'leads' } } },
  'cholesterol-apob': { figures: { 'What it is': { figure: 'apobParticles', place: 'after' } } },
  'urgent-care': { urgent: ['Call your emergency number now'] },
};

/** One section as a client draws it. */
export interface ReadingSection {
  readonly heading: string;
  readonly pieces: readonly ReadingPiece[];
  readonly figure?: LibraryFigure;
  readonly figurePlace?: FigurePlace;
  readonly urgent?: true;
}

/** A page's sections in reading order, grouped, with their drawings and urgency. */
export function readingOf(page: LibraryPage): ReadingSection[] {
  const shown = Object.prototype.hasOwnProperty.call(LIBRARY_PRESENTATION, page.id) ? LIBRARY_PRESENTATION[page.id] : undefined;
  const sections = [...page.sections];
  const at = shown?.lead === undefined ? -1 : sections.findIndex((section) => section.heading === shown.lead);
  if (at > 0) sections.unshift(...sections.splice(at, 1));
  return sections.map((section) => {
    const drawn = shown?.figures && Object.prototype.hasOwnProperty.call(shown.figures, section.heading) ? shown.figures[section.heading] : undefined;
    return {
      heading: section.heading,
      pieces: pieces(section.blocks),
      ...(drawn ? { figure: drawn.figure, figurePlace: drawn.place } : {}),
      ...(shown?.urgent?.includes(section.heading) ? { urgent: true as const } : {}),
    };
  });
}

/** The library page `id` as it reads, or null for an id the library does not hold. */
export function libraryReading(id: string): { sections: ReadingSection[]; foldSources: boolean } | null {
  const page = libraryPage(id);
  return page ? { sections: readingOf(page), foldSources: true } : null;
}
