// US-77 AC32: the screen answer carries the question cards (plan.questions), placed against its own plan.topics in the
// same call. The app splits the screen's topic cards at `cardsAbove`, so for every golden record the count must be the
// anchor rule run over the answer's own topic cards.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cardsAboveQuestions } from '../src/library/question-cards';
import { TOPICS } from '../src/plan-sections';
import { recordGoldenRecords, recordGrid } from '../src/record-plan.fixtures';
import { screenCallers } from './record-screen.test-helpers';
import { newRecord } from '../../../ios/engine/my-data';
import { parityFixtures } from '../../../ios/engine/fixtures.mjs';

const NOW = '2026-10-21T08:00:00.000Z';
const DEVICE = 'question-cards-test';
const sample = JSON.parse(readFileSync(join(__dirname, '../../../docs/examples/health-roadmap.sample.json'), 'utf8'));
const minorNoHeight = JSON.parse(JSON.stringify(sample));
minorNoHeight.profile.birthYear = 2012;
delete minorNoHeight.profile.heightCm;

const records: Array<[string, unknown]> = [
  ...Object.entries(parityFixtures(sample) as Record<string, unknown>),
  ['known minor, no height', minorNoHeight],
  ...Object.entries(recordGoldenRecords()),
  ...recordGrid(),
];

const callers = screenCallers(NOW, DEVICE);

describe.each(callers)('$name US-77 AC32: plan.questions agrees with plan.topics in the same screen answer', ({ draw }) => {
  it.each(records)('%s', (_name, record) => {
    const json = JSON.stringify(record);
    const { plan: shown } = draw(json);
    const answer = shown.questions!;
    expect(answer, 'every answer carries the question cards').toBeDefined();
    const known = new Set(TOPICS.map(({ topic }) => topic));
    const sent = answer.cards.map(card => card.id);
    const placed: string[] = [];
    for (const [topic, placement] of Object.entries(answer.topics)) {
      expect(known.has(topic as never), topic).toBe(true);
      const cards = ('topics' in shown && shown.topics?.sections.find(section => section.topic === topic)?.cards) || [];
      const expected = placement.amongCards.length > 0 ? cardsAboveQuestions(cards) : cards.length;
      expect(placement.cardsAbove, `${topic}: ${JSON.stringify(cards.map(c => c.suggestions.map(s => s.id)))}`).toBe(expected);
      placed.push(...placement.underRows, ...placement.amongCards, ...placement.last);
    }
    expect(placed.sort(), 'every card sent is placed once').toEqual([...sent].sort());
  });
});

it.each(callers)('$name: on the sample, protein follows the screen\'s alcohol card, with a Weight card above it', ({ draw }) => {
  const json = JSON.stringify(sample);
  const { plan: shown } = draw(json);
  const topics = shown.questions!.topics;
  if (!('topics' in shown)) throw new Error('Expected topics');
  const weight = shown.topics!.sections.find(section => section.topic === 'weight')!.cards;
  const alcohol = weight.findIndex(card => card.suggestions.some(s => s.id === 'reduce-alcohol'));
  expect(alcohol).toBeGreaterThanOrEqual(0);
  expect(topics.weight).toMatchObject({ amongCards: ['protein'], cardsAbove: alcohol + 1 });
});

it.each(callers)('$name US-77 AC32: a known minor with no height is offered the protein question alone', ({ draw }) => {
  const { plan: shown } = draw(JSON.stringify(minorNoHeight));
  expect(shown.questions?.topics.weight?.amongCards).toEqual(['protein']);
  expect(shown.questions?.cards.map(card => card.id)).toEqual(['protein']);
});

const allQuestions = ['weight-sugar', 'protein', 'apob', 'blood-pressure'];
describe.each(callers)('$name US-79 AC33', ({ draw }) => {
  it.each([
    ['empty record', newRecord(NOW, DEVICE, 'en-NZ', 'Pacific/Auckland'), allQuestions],
    ['full adult record', sample, allQuestions],
    ['known minor', minorNoHeight, ['protein']],
  ] as const)('offers the question cards for %s', (_, record, expected) => {
    expect(draw(JSON.stringify(record)).plan.questions?.cards.map(card => card.id)).toEqual(expected);
  });
});
