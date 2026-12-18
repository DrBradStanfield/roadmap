// US-77 AC32: a plan layout that throws never takes the question cards with it. screenJson then draws without topics;
// questionCardsJson still answers every offered card with no layout, and still tells a known minor by birth data.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as planSectionsModule from '../../packages/health-core/src/plan-sections';
import { questionCardsJson } from './entry';

vi.mock('../../packages/health-core/src/plan-sections', async (original) => {
  const real = await original<typeof planSectionsModule>();
  return { ...real, topicSections: vi.fn(() => { throw new Error('layout broke'); }) };
});

const NOW = '2026-10-21T08:00:00.000Z';
const sample = JSON.parse(readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8'));
const answer = (record: unknown) => JSON.parse(questionCardsJson(JSON.stringify(record), NOW, 'fallback-test')) as {
  cards: Array<{ id: string }>; topics: Record<string, { underRows: string[]; amongCards: string[]; cardsAbove: number; last: string[] }>;
};

describe('US-77 AC32: questionCardsJson with a layout that throws', () => {
  it('still answers every card for an adult, with no topic cards to sit among', () => {
    const { cards, topics } = answer(sample);
    expect(vi.mocked(planSectionsModule.topicSections)).toHaveBeenCalled();
    expect(cards.map(card => card.id)).toEqual(['weight-sugar', 'protein', 'apob', 'blood-pressure']);
    expect(topics.weight).toEqual({ underRows: ['weight-sugar'], amongCards: ['protein'], cardsAbove: 0, last: [] });
  });

  it('still offers a known minor protein alone (US-79 AC7)', () => {
    const { cards, topics } = answer({ ...sample, profile: { ...sample.profile, birthYear: 2012 } });
    expect(cards.map(card => card.id)).toEqual(['protein']);
    expect(topics.cholesterol?.last).toEqual([]);
    expect(topics.bloodPressure?.last).toEqual([]);
  });
});
