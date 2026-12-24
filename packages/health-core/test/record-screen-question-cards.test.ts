import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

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
      expect(placement).toMatchObject({ cardsAbove: cards.length, underRows: [], amongCards: [] });
      placed.push(...placement.last);
    }
    expect(placed.sort(), 'every card sent is placed once').toEqual([...sent].sort());
  });
});

it.each(callers)('$name: on the sample, US-77 AC49 both weight questions follow all cards', ({ draw }) => {
  const json = JSON.stringify(sample);
  const { plan: shown } = draw(json);
  const topics = shown.questions!.topics;
  if (!('topics' in shown)) throw new Error('Expected topics');
  const weight = shown.topics!.sections.find(section => section.topic === 'weight')!.cards;
  const alcohol = weight.findIndex(card => card.suggestions.some(s => s.id === 'reduce-alcohol'));
  expect(alcohol).toBeGreaterThanOrEqual(0);
  expect(topics.weight).toMatchObject({ last: ['weight-sugar', 'protein'], cardsAbove: weight.length });
});

it.each(callers)('$name US-77 AC32: a known minor with no height is offered the protein question alone', ({ draw }) => {
  const { plan: shown } = draw(JSON.stringify(minorNoHeight));
  expect(shown.questions?.topics.weight?.last).toEqual(['protein']);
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
