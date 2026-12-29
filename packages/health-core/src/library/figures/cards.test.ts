import { expect, it } from 'vitest';
import { LIPID_DIET_ADVICE, recordLipidDietCard } from '../../suggestions-lifestyle-always';
import { plainSuggestion, planSections } from '../../plan-sections';
import { CARD_FIGURE_ASPECT, CARD_FIGURES } from './cards';
import { palette } from './palette';
import { tiesSteps, transition } from './playback';
import { scenes } from './registry';

it('US-77 AC53 every card figure names a registered scene in the reserved shape, with one step per segment and colours from the palette', () => {
  expect(CARD_FIGURES.size).toBeGreaterThan(0);
  for (const [id, { figure, legend, steps }] of CARD_FIGURES) {
    const scene = scenes.get(figure)!;
    expect(transition({ kind: 'playing', run: 1, segment: steps.length - 1 },
      { kind: 'finished', run: 1, segment: steps.length - 1 }, steps.length)).toEqual({ kind: 'resting', run: 1 });
    expect(scene, id).toBeDefined();
    expect(scene.aspect, id).toBe(CARD_FIGURE_ASPECT);
    expect(tiesSteps(scene.segmentEnds, steps.length), id).toBe(true);
    for (const { fill, edge } of legend) for (const shade of [fill, edge ?? fill]) expect(palette, id).toHaveProperty(shade.colour);
  }
});

it('US-77 AC53 the cholesterol foods card carries its drawing, legend and four steps beside its whole advice', () => {
  const card = recordLipidDietCard();
  const [shown] = planSections([card])[0].cards[0].suggestions;
  expect(shown).toEqual({ ...card, figure: CARD_FIGURES.get('lipid-diet') });
  expect(shown.figure!.legend.map(mark => mark.label)).toEqual(['Bile acids', 'LDL cholesterol', 'Fiber gel']);
  expect(shown.figure!.steps).toEqual([
    'Your liver uses cholesterol to make bile acids for your gut.',
    'Without this fiber, your gut takes most of them back up to the liver.',
    'Soluble fiber from oats and psyllium forms a gel. It catches some bile acids and carries them out.',
    'To make more, your liver pulls LDL cholesterol out of your blood. So the LDL in your blood can fall.',
  ]);
  expect(shown.description).toBe(LIPID_DIET_ADVICE);
  expect(card).not.toHaveProperty('figure');
});

it('US-77 AC53 a card with a drawing is never a plain tip, and a card without one gets no figure', () => {
  const tip = { id: 'tip', category: 'nutrition', priority: 'info', title: 'T', description: 'D' } as const;
  expect(plainSuggestion(tip)).toBe(true);
  expect(plainSuggestion({ ...tip, figure: CARD_FIGURES.get('lipid-diet') })).toBe(false);
  expect(planSections([tip])[0].cards[0].suggestions[0]).toEqual({ ...tip, plain: true });
});

it.each([
  ['protein-target', 'muscleProtein', ['Food protein', 'Amino acids', 'Muscle protein']],
  ['fiber', 'colonFiber', ['Fiber', 'Gut bacteria', 'Butyrate']],
  ['exercise-cardio', 'weeklyCardio', ['Moderate cardio', 'Vigorous cardio', 'Weekly goal']],
  ['exercise-strength', 'chairStand', ['Working muscles', 'Added weight', 'Starting position']],
] as const)('US-77 AC54 the plan adds the drawing and key to %s without rewriting the suggestion', (id, figure, labels) => {
  const card = { id, category: id.startsWith('exercise') ? 'exercise' : 'nutrition',
    priority: 'info', title: 'Title', description: 'Advice' } as const;
  const [shown] = planSections([card])[0].cards[0].suggestions;
  expect(shown).toEqual({ ...card, figure: CARD_FIGURES.get(id) });
  expect(shown.figure?.figure).toBe(figure);
  expect(shown.figure?.legend.map(mark => mark.label)).toEqual(labels);
  expect(shown.figure?.steps).toHaveLength(4);
  expect(card).not.toHaveProperty('figure');
});
