import { describe, expect, it } from 'vitest';
import { planMeasures } from './plan-measures';
import { QUESTION_CARDS, questionCardsFor, questionCardsResource } from './question-cards';
import approved from './__fixtures__/question-cards-approved.json';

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
