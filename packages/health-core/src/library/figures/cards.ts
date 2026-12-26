import type { LibraryFigure } from '../reading';
import type { Ink } from './palette';

export interface FigureShade { readonly colour: Ink; readonly opacity?: number }

export interface FigureMark {
  readonly label: string;
  readonly shape: 'dot' | 'block';
  readonly fill: FigureShade;
  readonly edge?: FigureShade;
}

/** A suggestion card's drawing, its legend and its steps, one per segment of the scene. */
export interface CardFigure {
  readonly figure: LibraryFigure;
  /** What a screen reader calls the legend. */
  readonly legendLabel: string;
  readonly legend: readonly FigureMark[];
  readonly steps: readonly string[];
}

/** Width over height of every card's scene, for the space held while a scene loads. */
export const CARD_FIGURE_ASPECT = 1.2;

/** By suggestion id. */
export const CARD_FIGURES: ReadonlyMap<string, CardFigure> = new Map([
  ['lipid-diet', {
    figure: 'solubleFibre',
    legendLabel: 'Key',
    legend: [
      { label: 'Bile acids', shape: 'dot', fill: { colour: 'marker' } },
      { label: 'LDL cholesterol', shape: 'dot', fill: { colour: 'body' }, edge: { colour: 'edge' } },
      { label: 'Fibre gel', shape: 'block', fill: { colour: 'tapeLight', opacity: 0.3 }, edge: { colour: 'tapeLight', opacity: 0.6 } },
    ],
    steps: [
      'Your liver uses cholesterol to make bile acids for your gut.',
      'Without this fibre, your gut takes most of them back up to the liver.',
      'Soluble fibre from oats and psyllium forms a gel. It catches some bile acids and carries them out.',
      'To make more, your liver pulls LDL cholesterol out of your blood. So the LDL in your blood falls.',
    ],
  }],
]);
