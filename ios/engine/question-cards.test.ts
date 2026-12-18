// US-77 AC32: the screen answer carries the question cards (plan.questions), placed against its own plan.topics in the
// same call. The app splits the screen's topic cards at `cardsAbove`, so for every golden record the count must be the
// anchor rule run over the answer's own topic cards.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardsAboveQuestions } from '../../packages/health-core/src/library/question-cards';
import { TOPICS, type TopicCard } from '../../packages/health-core/src/plan-sections';
import { recordGoldenRecords, recordGrid } from '../../packages/health-core/src/record-plan.fixtures';
import { screenJson } from './entry';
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
type Shown = { plan: { topics?: { sections: Array<{ topic: string; cards: Card[] }> }; questions?: { cards: Array<{ id: string }>; topics: Record<string, Placement> } } };

describe('US-77 AC32: plan.questions agrees with plan.topics in the same screen answer', () => {
  it.each(records)('%s', (_name, record) => {
    const json = JSON.stringify(record);
    const shown = JSON.parse(screenJson(json, NOW, DEVICE, '{}')) as Shown;
    const answer = shown.plan.questions!;
    expect(answer, 'every answer carries the question cards').toBeDefined();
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
  const shown = JSON.parse(screenJson(json, NOW, DEVICE, '{}')) as Shown;
  const topics = shown.plan.questions!.topics;
  const weight = shown.plan.topics!.sections.find(section => section.topic === 'weight')!.cards;
  const alcohol = weight.findIndex(card => card.suggestions.some(s => s.id === 'reduce-alcohol'));
  expect(alcohol).toBeGreaterThanOrEqual(0);
  expect(topics.weight).toMatchObject({ amongCards: ['protein'], cardsAbove: alcohol + 1 });
});

it('US-77 AC32: a known minor with no height is offered the protein question alone', () => {
  const shown = JSON.parse(screenJson(JSON.stringify(minorNoHeight), NOW, DEVICE, '{}')) as Shown;
  expect(shown.plan.questions?.cards.map(card => card.id)).toEqual(['protein']);
});
