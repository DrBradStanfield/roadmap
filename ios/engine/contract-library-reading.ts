// Unknown piece kinds must fall back to plain blocks so no word is dropped.
// Unknown drawings or places omit the drawing. Unknown layouts keep the list's own order.
import * as z from '../../packages/health-core/src/zod';
import { maybe } from './contract-upload-view';
import { flag, text } from './contract-wire';
import type { FigurePlace, LibraryFigure } from '../../packages/health-core/src/library/reading';

const FIGURES = { waistMeasuring: true, waistHeight: true, bloodPressureCuff: true, apobParticles: true, solubleFibre: true,
  muscleProtein: true, colonFiber: true, weeklyCardio: true, chairStand: true } satisfies Record<LibraryFigure, true>;
const PLACES = { leads: true, after: true } satisfies Record<FigurePlace, true>;

const layout = z.enum(['steps', 'rows', 'bullets']).check(z.meta({ id: 'LibraryListLayout', open: true }));
const item = z.object({ label: z.optional(text), text, whole: maybe(text) }).check(z.meta({ id: 'LibraryReadingItem' }));
const piece = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('prose'), runs: z.array(text) }),
  z.object({ kind: z.literal('list'), lead: z.optional(text), ordered: flag, items: z.array(item), layout: maybe(layout), labelColumn: maybe(flag), tiesFigure: maybe(flag) }),
  z.object({ kind: z.literal('paragraph'), text }),
  z.object({ kind: z.literal('view'), label: text, paragraphs: z.array(text) }),
  z.object({ kind: z.literal('note'), text }),
]).check(z.meta({ id: 'LibraryReadingPiece' }));
export const figure = z.enum(Object.keys(FIGURES) as [LibraryFigure, ...LibraryFigure[]]).check(z.meta({ id: 'LibraryFigureKey', open: true }));
const place = z.enum(Object.keys(PLACES) as [FigurePlace, ...FigurePlace[]]).check(z.meta({ id: 'LibraryFigurePlace', open: true }));
const section = z.object({
  heading: text, pieces: z.array(piece), figure: z.optional(figure), figurePlace: z.optional(place), urgent: z.optional(flag),
}).check(z.meta({ id: 'LibraryReadingSection' }));

export const LIBRARY_READING = z.nullable(z.object({ sections: z.array(section), foldSources: maybe(flag) }).check(z.meta({ id: 'LibraryReading' })));
