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
      { label: 'Fiber gel', shape: 'block', fill: { colour: 'tapeLight', opacity: 0.3 }, edge: { colour: 'tapeLight', opacity: 0.6 } },
    ],
    steps: [
      'Your liver uses cholesterol to make bile acids for your gut.',
      'Without this fiber, your gut takes most of them back up to the liver.',
      'Soluble fiber from oats and psyllium forms a gel. It catches some bile acids and carries them out.',
      'To make more, your liver pulls LDL cholesterol out of your blood. So the LDL in your blood can fall.',
    ],
  }],
  // Nordic review 2023, 10.29219/fnr.v67.10261. Gorissen 2020, 10.1093/jn/nxaa024.
  ['protein-target', {
    figure: 'muscleProtein', legendLabel: 'Key',
    legend: [
      { label: 'Food protein', shape: 'dot', fill: { colour: 'tab' } },
      { label: 'Amino acids', shape: 'dot', fill: { colour: 'marker' } },
      { label: 'Muscle protein', shape: 'dot', fill: { colour: 'landmark' } },
    ],
    steps: [
      'Your muscles keep breaking down old proteins and making new ones.',
      'Your gut breaks down protein from food into small parts called amino acids.',
      'Your blood carries these amino acids to your muscles.',
      'Your muscles use some of them to make new protein.',
    ],
  }],
  // 10.3389/fmicb.2026.1927734
  ['fiber', {
    figure: 'colonFiber', legendLabel: 'Key',
    legend: [
      { label: 'Fiber', shape: 'block', fill: { colour: 'marker' } },
      { label: 'Gut bacteria', shape: 'block', fill: { colour: 'landmark' } },
      { label: 'Butyrate', shape: 'dot', fill: { colour: 'tab' } },
    ],
    steps: [
      "Your body can't break down all the fiber you eat.",
      'Some of that fiber reaches your colon, where many bacteria live.',
      'Some bacteria break down fiber and make a substance called butyrate.',
      'The cells that line your colon can use butyrate for fuel.',
    ],
  }],
  // Piercy 2018, 10.1001/jama.2018.14854. CDC, What Counts as Physical Activity for Adults.
  ['exercise-cardio', {
    figure: 'weeklyCardio', legendLabel: 'Key',
    legend: [
      { label: 'Moderate cardio', shape: 'block', fill: { colour: 'marker' } },
      { label: 'Vigorous cardio', shape: 'block', fill: { colour: 'tab' } },
      { label: 'Weekly goal', shape: 'block', fill: { colour: 'landmark' } },
    ],
    steps: [
      'A brisk walk can count as moderate cardio.',
      'Running can count as vigorous cardio.',
      'For your weekly goal, each vigorous minute counts as about two moderate minutes.',
      'So you can mix both kinds of cardio to reach your goal.',
    ],
  }],
  // Liu 2009, 10.1002/14651858.CD002759.pub2. Caruthers 2016, 10.1123/jab.2015-0291.
  ['exercise-strength', {
    figure: 'chairStand', legendLabel: 'Key',
    legend: [
      { label: 'Working muscles', shape: 'block', fill: { colour: 'marker' } },
      { label: 'Added weight', shape: 'block', fill: { colour: 'tab' } },
      { label: 'Starting position', shape: 'block', fill: { colour: 'object' }, edge: { colour: 'objectEdge' } },
    ],
    steps: [
      'Your leg muscles help you stand up from a chair.',
      'Strength training makes your muscles work against a force.',
      'Over time, you can make the exercise harder as you get stronger.',
      'In older adults, this training can make it easier to get out of a chair.',
    ],
  }],
]);
