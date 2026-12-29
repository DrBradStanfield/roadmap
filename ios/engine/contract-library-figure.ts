// The scene is opaque here. validateScene must check it before it is sent.
// The renderer draws nothing from a scene it cannot read.
import * as z from '../../packages/health-core/src/zod';
import { number, text } from './contract-wire';

// strongLight and strongDark are the Increase Contrast colours.
const ink = z.object({ light: text, dark: text, strongLight: text, strongDark: text }).check(z.meta({ id: 'FigureInkValues' }));

export const LIBRARY_FIGURE = z.nullable(z.object({
  scene: z.unknown(), palette: z.record(z.string(), ink), contrastWeight: number, minimumStroke: number,
  // miterLimit applies to strokes without round set.
  // figureLabel and replayLabel are the drawing's and Replay's accessible names.
  miterLimit: z.optional(number), figureLabel: z.optional(text), replayLabel: z.optional(text), pauseLabel: z.optional(text),
}).check(z.meta({ id: 'LibraryFigureArt' })));
