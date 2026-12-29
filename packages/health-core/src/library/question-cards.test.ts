import { readCode } from '../../../../tests/source-code.mjs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { planMeasures } from '../plan-measures';
import { STAT_TILE_ABOUT } from '../stat-tile-about';
import approved from '../__fixtures__/question-cards-approved.json';
import { cardsAboveQuestions, placeQuestionCards, QUESTION_CARDS, questionCardsFor, type QuestionCard } from './question-cards';

const card = (category: string, ...ids: string[]) => ({ category, suggestions: ids.map(id => ({ id })) }) as never;

describe('US-77 AC12 approved question cards', () => {
  const content = QUESTION_CARDS.map(({ topic: _topic, ...card }) => card);
  // US-79 AC6: the committed fixture is the approved reference. The owner's ruling of 2026-12-18 (US-77 AC32) changed
  // the weight card's entry once, from the entry before it in git history: the label, STAT_TILE_ABOUT.whtr as the
  // lead, the former lead as the first paragraph, everything else unchanged.
  it('keeps the approved text, block kinds and source order (US-79 AC6)', () => {
    expect(content).toStrictEqual(approved);
  });

  it('leads the ratio card with the approved ratio line, by reference (US-77 AC32)', () => {
    const ratio = QUESTION_CARDS.find(c => c.id === 'weight-sugar')!;
    expect(ratio.label).toBe('What is waist-to-height ratio?');
    expect(ratio.lead).toBe(STAT_TILE_ABOUT.whtr);
    expect(ratio.sections[0].heading).toBe('How to measure your waist');
    expect(ratio.intro).toBe(approved[0].intro);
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

describe('US-77 AC32 where the question cards sit', () => {
  // The anchor rule: after the last card holding alcohol, else after the last nutrition card, else after every card.
  it.each([
    ['the record plan: waist prompt, nutrition with alcohol, a general card', [card('general', 'measure-waist'), card('nutrition', 'protein-target', 'fiber', 'reduce-alcohol'), card('general', 'x')], 2],
    ['alcohol wins over a later nutrition card', [card('nutrition', 'reduce-alcohol'), card('nutrition', 'fiber'), card('general', 'x')], 1],
    ['no alcohol card: after the last nutrition card', [card('nutrition', 'protein-target'), card('general', 'x'), card('nutrition', 'fiber'), card('general', 'y')], 3],
    ['no nutrition card: after every card, still above Medications', [card('general', 'x'), card('general', 'y')], 2],
    ['no cards (no plan yet)', [], 0],
  ])('%s', (_, cards, above) => {
    expect(cardsAboveQuestions(cards)).toBe(above);
  });

  const layout = [card('general', 'measure-waist'), card('nutrition', 'protein-target', 'reduce-alcohol'), card('general', 'x')];
  it('places the ratio under the rows, protein among the cards and the rest last, for an adult', () => {
    const answer = placeQuestionCards(topic => (topic === 'weight' ? layout : []), false);
    expect(answer.topics).toEqual({
      weight: { underRows: ['weight-sugar'], amongCards: ['protein'], cardsAbove: 2, last: [] },
      cholesterol: { underRows: [], amongCards: [], cardsAbove: 0, last: ['apob'] },
      bloodPressure: { underRows: [], amongCards: [], cardsAbove: 0, last: ['blood-pressure'] },
    });
    expect(answer.cards.map(c => c.id)).toEqual(['weight-sugar', 'protein', 'apob', 'blood-pressure']);
    expect(answer.cards.every(card => card.foldSources === false)).toBe(true);
    expect(answer.cards[0]).toStrictEqual({ ...approved[0], foldSources: false });
  });

  it('offers a known minor protein alone, and sends only that card (US-79 AC7)', () => {
    const answer = placeQuestionCards(() => [], true);
    expect(answer.topics.weight).toEqual({ underRows: [], amongCards: ['protein'], cardsAbove: 0, last: [] });
    expect(answer.topics.cholesterol?.last).toEqual([]);
    expect(answer.topics.bloodPressure?.last).toEqual([]);
    expect(answer.cards.map(c => c.id)).toEqual(['protein']);
  });

  it('fails loudly on a card with no place, never landing it last unseen', () => {
    const stray = { ...QUESTION_CARDS[1], id: 'new-card' } as unknown as QuestionCard;
    expect(() => placeQuestionCards(() => [], false, [...QUESTION_CARDS, stray])).toThrow('question card new-card has no place on My health');
  });

  it('names only topics the iPhone knows (HealthTopic in TopicPlan.swift)', () => {
    const swift = readCode(join(__dirname, '../../../../ios/HealthRoadmap/MyData/TopicPlan.swift'));
    const known = swift.match(/enum HealthTopic: [^{]*\{\n\s*case ([\w, ]+)\n/)![1].split(', ');
    const topics = Object.keys(placeQuestionCards(() => [], false).topics);
    expect(topics).not.toHaveLength(0);
    for (const topic of topics) expect(known).toContain(topic);
  });
});
