import { describe, expect, it } from 'vitest';
import { planMeasures } from './plan-measures';
import { QUESTION_CARDS, questionCardsFor, questionCardsResource } from './question-cards';
import { STAT_TILE_ABOUT } from './stat-tile-about';
import approved from './__fixtures__/question-cards-approved.json';
import before from './__fixtures__/question-cards-weight-sugar-before.json';

describe('US-77 AC12 approved question cards', () => {
  const content = QUESTION_CARDS.map(({ topic: _topic, ...card }) => card);
  // US-79 AC6: the committed fixture is the approved reference, written once from the Swift originals, which are gone.
  it('keeps the approved text, block kinds and source order (US-79 AC6)', () => {
    expect(content).toStrictEqual(approved);
  });

  // US-79 AC7: the iPhone reads which cards a topic offers from its bundled copy, so it keeps no rule of its own.
  it('gives the iPhone every card and each topic\'s offer for an adult and a known minor (US-79 AC7)', () => {
    const { cards, topics } = questionCardsResource();
    expect(cards).toBe(QUESTION_CARDS);
    for (const minor of [false, true]) {
      const offer = minor ? topics.minor : topics.adult;
      expect(Object.keys(offer)).toEqual(['weight', 'cholesterol', 'bloodPressure']);
      for (const topic of ['weight', 'cholesterol', 'bloodPressure'] as const) {
        expect(offer[topic]).toEqual(questionCardsFor(topic, { minor }).map(card => card.id));
      }
    }
    expect(topics.minor).toEqual({ weight: ['protein'], cholesterol: [], bloodPressure: [] });
  });

  // The owner's ruling, 2026-12-18 (US-77 AC31): the weight card's button reads "What is waist-to-height ratio?". The
  // fixture's entry was derived from the one before it (question-cards-weight-sugar-before.json, the old entry word for
  // word): the new label, STAT_TILE_ABOUT.whtr as the lead, the former lead as the first paragraph, all else unchanged.
  it('leads the weight card with the ratio line and keeps every original string in order (US-77 AC31)', () => {
    const card = QUESTION_CARDS.find(c => c.id === 'weight-sugar')!;
    expect(card.label).toBe('What is waist-to-height ratio?');
    expect(card.lead).toBe(STAT_TILE_ABOUT.whtr);
    const { label: _label, lead, ...rest } = before;
    expect(approved[0]).toStrictEqual({ ...before, label: 'What is waist-to-height ratio?', lead: STAT_TILE_ABOUT.whtr, intro: lead });
    // Every string of the old card but its question, in reading order, now follows the ratio line.
    const strings = (c: { lead: string; intro?: string; sections: typeof rest.sections; sources: typeof rest.sources }) => [
      c.lead, ...(c.intro ? [c.intro] : []),
      ...c.sections.flatMap(s => [s.heading, ...s.blocks.flatMap(b => ('items' in b ? b.items : [b.text]))]),
      ...c.sources.flatMap(s => [s.label, s.url]),
    ];
    expect(strings(card)).toEqual([STAT_TILE_ABOUT.whtr, ...strings({ lead, ...rest })]);
  });

  const now = new Date(2026, 11, 18);
  it.each([
    ['18', { birthYear: 2008, birthMonth: 12 }, false],
    ['17', { birthYear: 2009, birthMonth: 12 }, true],
    ['18 this year, month missing', { birthYear: 2008 }, true],
    ['unknown', {}, false],
  ] as const)('selects cards in display order for age %s', (_, birth, expectedMinor) => {
    const minor = planMeasures({ heightCm: 170, ...birth }, now).knownMinor;
    expect(Boolean(minor)).toBe(expectedMinor);
    const ids = (topic: Parameters<typeof questionCardsFor>[0]) => questionCardsFor(topic, { minor }).map(card => card.id);
    expect(ids('weight')).toEqual(expectedMinor ? ['protein'] : ['weight-sugar', 'protein']);
    expect(ids('bloodPressure')).toEqual(expectedMinor ? [] : ['blood-pressure']);
    expect(ids('cholesterol')).toEqual(expectedMinor ? [] : ['apob']);
  });
});
