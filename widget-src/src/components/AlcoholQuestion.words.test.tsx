// @vitest-environment jsdom
// US-60 AC3, AC4 (lead M22): the alcohol answer's words, one copy in health-core for both apps.
// One table pins About you's choices, the Dismiss button and the dialog's buttons for each answer,
// byte for byte as main drew them, on the web, in health-core and in what the engine sends the phone.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Suggestion } from '@roadmap/health-core/types';
import { ALCOHOL_DISMISS, ALCOHOL_OPTIONS, ALCOHOL_UNANSWERED, alcoholChoices, appAlcoholQuestion } from '@roadmap/health-core/alcohol-question-words';
import { alcoholDismiss } from './AlcoholQuestion';

/** Copied from main's AlcoholQuestion.tsx and PlanCardView.swift before the move (2026-12-13). */
const WORDS = {
  options: [{ value: 'none', label: "I don't drink" }, { value: 'drinks', label: 'I drink' }],
  unanswered: 'Not answered',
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
  it('About you\'s choices and its unanswered word', () => {
    expect(ALCOHOL_OPTIONS).toEqual(WORDS.options);
    expect(ALCOHOL_UNANSWERED).toBe(WORDS.unanswered);
  });

  it('health-core\'s Dismiss word and buttons for each answer, as the engine sends them to the phone', () => {
    expect(ALCOHOL_DISMISS).toBe(WORDS.dismiss);
    expect(alcoholChoices(false)).toEqual(WORDS.choices.unanswered);
    expect(alcoholChoices(true)).toEqual(WORDS.choices.drinks);
    for (const inCloud of [true, false]) {
      expect(appAlcoholQuestion(undefined, inCloud)).toMatchObject({ dismiss: WORDS.dismiss, choices: WORDS.choices.unanswered });
      expect(appAlcoholQuestion('drinks', inCloud)).toMatchObject({ dismiss: WORDS.dismiss, choices: WORDS.choices.drinks });
    }
  });

  it.each([['unanswered', undefined], ['drinks', 'drinks' as const]])('%s: the Dismiss button and the dialog\'s buttons', (key, answer) => {
    expect(drawn(answer)).toEqual({ dismiss: WORDS.dismiss, buttons: WORDS.choices[key as keyof typeof WORDS.choices].map((c) => c.label) });
  });

  it('the iPhone app keeps no copy: it draws what the engine sends', () => {
    const swift = ['../../../ios/HealthRoadmap/Plan/PlanCardView.swift', '../../../ios/HealthRoadmap/MyData/MyData.swift', '../../../ios/HealthRoadmap/MyData/MyDataView+Settings.swift']
      .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
      // Code only: a comment may name the words.
      .split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
    for (const words of [...WORDS.options.map((o) => o.label), ...WORDS.choices.drinks.map((c) => c.label), WORDS.dismiss, WORDS.unanswered]) {
      expect(swift).not.toContain(`"${words}"`);
    }
  });
});
