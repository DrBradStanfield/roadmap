// US-60 AC7 (lead M10b): screenJson sends the alcohol question's words on the reduce-alcohol
// suggestion, health-core's appAlcoholQuestion, wherever the app draws that card.
import { describe, expect, it } from 'vitest';
import { appAlcoholQuestion } from '../../packages/health-core/src/alcohol-question-words';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { applyEdit, newRecord } from './my-data';
import { screenJson } from './entry';

const NOW = '2026-10-21T08:00:00.000Z';
type Shown = { id: string; alcoholQuestion?: unknown };
type Card = { suggestions: Shown[] };

/** A man of 56 at 175 cm and 100 kg, so the plan suggests reducing alcohol; then the edits given. */
function record(...edits: object[]): string {
  let file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland') as RoadmapFile;
  for (const edit of [{ kind: 'profile', sex: 'male', birthYear: 1970, height: 175 }, { kind: 'add', metric: 'weight', value: 100, day: '2026-10-20' }, ...edits]) {
    const outcome = applyEdit(file, edit as never, NOW);
    if (!outcome.ok) throw new Error(outcome.message);
    file = outcome.file;
  }
  return JSON.stringify(file);
}

const plan = (text: string, isUS = false) => JSON.parse((screenJson as (...a: unknown[]) => string)(text, NOW, 'phone', '{}', isUS)).plan;
const shown = (cards: Card[]) => cards.flatMap((c) => c.suggestions);

describe('screenJson: the alcohol question\'s words (US-60 AC7)', () => {
  it.each([
    ['unanswered', [], undefined],
    ['a drinker', [{ kind: 'alcohol', alcohol: 'drinks' }], 'drinks' as const],
  ])('%s: the reduce-alcohol suggestion carries the shared words in the sections and the topics', (_, edits, answer) => {
    const { sections, topics } = plan(record(...edits));
    for (const suggestions of [shown(sections.flatMap((s: { cards: Card[] }) => s.cards)), shown(topics.sections.flatMap((s: { cards: Card[] }) => s.cards))]) {
      expect(suggestions.find((s) => s.id === 'reduce-alcohol')?.alcoholQuestion).toEqual(appAlcoholQuestion(answer));
      expect(suggestions.find((s) => s.id === 'reduce-alcohol')?.alcoholQuestion).toMatchObject({ title: answer ? 'Do you still drink alcohol?' : 'Do you drink alcohol?' });
      expect(suggestions.filter((s) => s.alcoholQuestion).map((s) => s.id)).toEqual(['reduce-alcohol']);
    }
  });

  it('a US storefront\'s sections carry them too', () => {
    const { usProducts } = plan(record(), true);
    expect(usProducts).toBeDefined();
    const drawn = shown(usProducts.flatMap((s: { cards: Card[] }) => s.cards));
    expect(drawn.find((s) => s.id === 'reduce-alcohol')?.alcoholQuestion).toEqual(appAlcoholQuestion());
  });

  it('a non-drinker has no card, so no words', () => {
    const { sections } = plan(record({ kind: 'alcohol', alcohol: 'none' }));
    expect(shown(sections.flatMap((s: { cards: Card[] }) => s.cards)).some((s) => s.alcoholQuestion)).toBe(false);
  });
});
