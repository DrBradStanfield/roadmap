// @vitest-environment jsdom
// US-60 AC3, AC4 (lead M22): the alcohol answer's words, as the web draws them. One table pins
// About you's choices, the Dismiss button and the dialog's buttons for each answer, byte for byte.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Suggestion } from '@roadmap/health-core/types';
import { ALCOHOL_OPTIONS, alcoholDismiss } from './AlcoholQuestion';

/** Copied from main's AlcoholQuestion.tsx and PlanCardView.swift before the move (2026-12-13). */
const WORDS = {
  options: [{ value: 'none', label: "I don't drink" }, { value: 'drinks', label: 'I drink' }],
  dismiss: 'Dismiss',
  choices: {
    unanswered: [{ label: "I don't drink", answer: 'none' }, { label: 'I drink', answer: 'drinks' }],
    drinks: [{ label: "I've stopped", answer: 'none' }, { label: 'I still drink', answer: null }],
  },
} as const;

const card = { id: 'reduce-alcohol', category: 'nutrition', priority: 'attention', title: 'T', description: 'D' } as Suggestion;

/** The Dismiss button's text, and the dialog's answer buttons (Cancel left out) once it opens. */
function drawn(answer?: 'drinks') {
  const { container } = render(<>{alcoholDismiss(card, { answer, onAnswer: () => {} })}</>);
  const dismiss = container.querySelector('button')!;
  const text = dismiss.textContent;
  fireEvent.click(dismiss);
  const buttons = [...document.querySelectorAll('[role="dialog"] .alcohol-dialog-actions button')].map((b) => b.textContent);
  return { dismiss: text, buttons };
}

afterEach(cleanup);

describe('US-60: the alcohol answer\'s words (lead M22)', () => {
  it('About you\'s choices', () => {
    expect(ALCOHOL_OPTIONS).toEqual(WORDS.options);
  });

  it.each([['unanswered', undefined], ['drinks', 'drinks' as const]])('%s: the Dismiss button and the dialog\'s buttons', (key, answer) => {
    expect(drawn(answer)).toEqual({ dismiss: WORDS.dismiss, buttons: WORDS.choices[key as keyof typeof WORDS.choices].map((c) => c.label) });
  });

  it('the iPhone app holds the same words', () => {
    const swift = ['../../../ios/HealthRoadmap/Plan/PlanCardView.swift', '../../../ios/HealthRoadmap/MyData/MyData.swift']
      .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n');
    for (const words of [...WORDS.options.map((o) => o.label), ...WORDS.choices.drinks.map((c) => c.label), WORDS.dismiss]) {
      expect(swift).toContain(`"${words}"`);
    }
  });
});
