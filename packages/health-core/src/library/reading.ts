/// <reference lib="es2022.intl" />
/**
 * How a library page reads (US-77 AC34): the grouping of each section's words for the eye and the page's
 * presentation (which section comes first, which carries a drawing and where, which is urgent), decided once here
 * for every client. Presentation only: every piece gives back the exact words it was made from (`pieceBlocks`), in
 * order, and nothing here reads a record. The iPhone draws this answer (`libraryReadingJson`); as does the web.
 */
import { libraryPage } from './index';
import type { LibraryPage, LibraryPageId } from './types';
import { pieces, type ReadingPiece } from './pieces';
export * from './pieces';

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
