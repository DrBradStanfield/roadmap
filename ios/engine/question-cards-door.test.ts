// US-77 AC32: the question cards door and the screen lay a record out the same way. The door places protein after
// the first `cardsAbove` of a topic's cards; the app splits the screen's own topic cards at that count. So for every
// golden record the count must be the anchor rule run over the screen answer's cards, or the two layout paths drifted.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardsAboveQuestions } from '../../packages/health-core/src/library/question-cards';
import { TOPICS, type TopicCard } from '../../packages/health-core/src/plan-sections';
import { recordGoldenRecords, recordGrid } from '../../packages/health-core/src/record-plan.fixtures';
import { questionCardsJson, screenJson } from './entry';
import { parityFixtures } from './fixtures.mjs';

const NOW = '2026-10-21T08:00:00.000Z';
const DEVICE = 'question-cards-test';
const sample = JSON.parse(readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8'));
const minorNoHeight = JSON.parse(JSON.stringify(sample));
minorNoHeight.profile.birthYear = 2012;
delete minorNoHeight.profile.heightCm;

const records: Array<[string, unknown]> = [
  ...Object.entries(parityFixtures(sample) as Record<string, unknown>),
  ['known minor, no height', minorNoHeight],
  ...Object.entries(recordGoldenRecords()),
  ...recordGrid(),
];

type Placement = { underRows: string[]; amongCards: string[]; cardsAbove: number; last: string[] };
type Card = Pick<TopicCard, 'category' | 'suggestions'>;

describe('US-77 AC32: questionCardsJson agrees with screenJson', () => {
  it.each(records)('%s', (_name, record) => {
    const json = JSON.stringify(record);
    const answer = JSON.parse(questionCardsJson(json, NOW, DEVICE)) as { cards: Array<{ id: string }>; topics: Record<string, Placement> };
    const shown = JSON.parse(screenJson(json, NOW, DEVICE, '{}')) as { plan: { topics?: { sections: Array<{ topic: string; cards: Card[] }> } } };
    const known = new Set(TOPICS.map(({ topic }) => topic));
    const sent = answer.cards.map(card => card.id);
    const placed: string[] = [];
    for (const [topic, placement] of Object.entries(answer.topics)) {
      expect(known.has(topic as never), topic).toBe(true);
      const cards = shown.plan.topics?.sections.find(section => section.topic === topic)?.cards ?? [];
      const expected = placement.amongCards.length > 0 ? cardsAboveQuestions(cards) : cards.length;
      expect(placement.cardsAbove, `${topic}: ${JSON.stringify(cards.map(c => c.suggestions.map(s => s.id)))}`).toBe(expected);
      placed.push(...placement.underRows, ...placement.amongCards, ...placement.last);
    }
    expect(placed.sort(), 'every card sent is placed once').toEqual([...sent].sort());
  });
});

it('is not vacuous: on the sample, protein follows the screen\'s alcohol card, with a Weight card above it', () => {
  const json = JSON.stringify(sample);
  const { topics } = JSON.parse(questionCardsJson(json, NOW, DEVICE)) as { topics: Record<string, Placement> };
  const shown = JSON.parse(screenJson(json, NOW, DEVICE, '{}')) as { plan: { topics: { sections: Array<{ topic: string; cards: Card[] }> } } };
  const weight = shown.plan.topics.sections.find(section => section.topic === 'weight')!.cards;
  const alcohol = weight.findIndex(card => card.suggestions.some(s => s.id === 'reduce-alcohol'));
  expect(alcohol).toBeGreaterThanOrEqual(0);
  expect(topics.weight).toMatchObject({ amongCards: ['protein'], cardsAbove: alcohol + 1 });
});
