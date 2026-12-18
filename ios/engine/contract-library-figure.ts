// US-77 AC37: libraryFigureJson's answer, a library drawing as data (health-core library/figures). The scene is
// opaque here: its format (scene.ts, version 1) is internal to this repository, checked by validateScene before it
// is sent, and read by the app's own renderer, which draws nothing from a scene it cannot read (US-25 AC74). The
// colours are the semantic names the scene uses, each in light, dark and Increase Contrast. miterLimit (optional, US-77
// AC43) is the format's miter limit for a stroke without round set; figureLabel and replayLabel (optional, AC43) are the
// drawing's and Replay's accessible names. An engine before AC43 leaves each out.
import * as z from '../../packages/health-core/src/zod';
import { number, text } from './contract-wire';

const ink = z.object({ light: text, dark: text, strongLight: text, strongDark: text }).check(z.meta({ id: 'FigureInkValues' }));

export const LIBRARY_FIGURE = z.nullable(z.object({
  scene: z.unknown(), palette: z.record(z.string(), ink), contrastWeight: number, minimumStroke: number,
  miterLimit: z.optional(number), figureLabel: z.optional(text), replayLabel: z.optional(text),
}).check(z.meta({ id: 'LibraryFigureArt' })));
