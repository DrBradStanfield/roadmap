/// <reference lib="es2022.intl" />
import { libraryPage } from './index';
import type { LibraryPage, LibraryPageId } from './types';
import { pieces, type ReadingPiece } from './pieces';
import { scenes } from './figures/registry';
import { tiesSteps } from './figures/playback';
export * from './pieces';

export type LibraryFigure = 'waistMeasuring' | 'waistHeight' | 'bloodPressureCuff' | 'apobParticles' | 'solubleFibre' | 'muscleProtein' | 'colonFiber' | 'weeklyCardio' | 'chairStand';
export type FigurePlace = 'leads' | 'after';

interface PagePresentation {
  /** The section read first, straight after the summary. */
  readonly lead?: string;
  /** Each drawing, by the heading of its section. */
  readonly figures?: Readonly<Record<string, { readonly figure: LibraryFigure; readonly place: FigurePlace }>>;
  // Headings of sections to act on at once.
  readonly urgent?: readonly string[];
}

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

export interface ReadingSection {
  readonly heading: string;
  readonly pieces: readonly ReadingPiece[];
  readonly figure?: LibraryFigure;
  readonly figurePlace?: FigurePlace;
  readonly urgent?: true;
}

export function readingOf(page: LibraryPage): ReadingSection[] {
  const shown = Object.prototype.hasOwnProperty.call(LIBRARY_PRESENTATION, page.id) ? LIBRARY_PRESENTATION[page.id] : undefined;
  const sections = [...page.sections];
  const at = shown?.lead === undefined ? -1 : sections.findIndex((section) => section.heading === shown.lead);
  if (at > 0) sections.unshift(...sections.splice(at, 1));
  return sections.map((section) => {
    const drawn = shown?.figures && Object.prototype.hasOwnProperty.call(shown.figures, section.heading) ? shown.figures[section.heading] : undefined;
    const scene = drawn && scenes.get(drawn.figure);
    return {
      heading: section.heading,
      pieces: scene ? tied(pieces(section.blocks), scene.segmentEnds) : pieces(section.blocks),
      ...(drawn ? { figure: drawn.figure, figurePlace: drawn.place } : {}),
      ...(shown?.urgent?.includes(section.heading) ? { urgent: true as const } : {}),
    };
  });
}

function tied(list: readonly ReadingPiece[], segmentEnds: readonly number[]): ReadingPiece[] {
  return list.map((piece) => piece.kind === 'list' ? { ...piece, tiesFigure: piece.layout === 'steps' && tiesSteps(segmentEnds, piece.items.length) } : piece);
}

export function libraryReading(id: string): { sections: ReadingSection[]; foldSources: boolean } | null {
  const page = libraryPage(id);
  return page ? { sections: readingOf(page), foldSources: true } : null;
}
