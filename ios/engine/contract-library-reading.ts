// US-77 AC34: libraryReadingJson's answer, how a library page reads (health-core library/reading.ts). Closed piece
// kinds: an app that meets one it does not know cannot read the answer and draws the page's plain blocks, so no word
// is ever dropped. The drawing names and places are open: one this build does not know draws no drawing. The list
// layout is open too: one this build does not know reads as the list's own order (US-25 AC74).
import * as z from '../../packages/health-core/src/zod';
import { maybe } from './contract-upload-view';
import { flag, text } from './contract-wire';
import type { FigurePlace, LibraryFigure } from '../../packages/health-core/src/library/reading';

// Every drawing and place health-core names, and no other: `satisfies` fails the build when one is added or removed.
const FIGURES = { waistMeasuring: true, waistHeight: true, bloodPressureCuff: true, apobParticles: true } satisfies Record<LibraryFigure, true>;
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
const figure = z.enum(Object.keys(FIGURES) as [LibraryFigure, ...LibraryFigure[]]).check(z.meta({ id: 'LibraryFigureKey', open: true }));
const place = z.enum(Object.keys(PLACES) as [FigurePlace, ...FigurePlace[]]).check(z.meta({ id: 'LibraryFigurePlace', open: true }));
const section = z.object({
  heading: text, pieces: z.array(piece), figure: z.optional(figure), figurePlace: z.optional(place), urgent: z.optional(flag),
}).check(z.meta({ id: 'LibraryReadingSection' }));

export const LIBRARY_READING = z.nullable(z.object({ sections: z.array(section), foldSources: maybe(flag) }).check(z.meta({ id: 'LibraryReading' })));
