// US-73 AC25: the iPhone reads a card's caution from the engine, an optional field on each suggestion in plan.sections,
// plan.usProducts and plan.topics: true on the cards in health-core's table (card-cautions.ts) and on the protein card in
// the reduced-kidney bands, absent on every other card.
import { describe, expect, it } from 'vitest';
import { CAUTION_CARD_IDS } from '../../packages/health-core/src/card-cautions';
import { addLabEgfr, baseRecord } from '../../packages/health-core/src/record-plan.fixtures';
import { screenJson } from './entry';
import { DEVICE, NOW, RECORDS } from './screen-golden.test-helpers';

type Sent = { id: string; caution?: unknown };
type Card = { suggestions: Sent[] };
type Plan = { sections?: { cards: Card[] }[]; usProducts?: { cards: Card[] }[]; topics?: { sections: { cards: Card[] }[]; screenings: Card[] } };

/** Every suggestion the screen answer sends, wherever it sits. */
function sent(record: unknown, isUS = false): Sent[] {
  const plan = (JSON.parse(screenJson(JSON.stringify(record), NOW, DEVICE, undefined, isUS)) as { plan: Plan }).plan;
  const cards = [...plan.sections ?? [], ...plan.usProducts ?? [], ...plan.topics?.sections ?? []].flatMap((s) => s.cards);
  return [...cards, ...plan.topics?.screenings ?? []].flatMap((c) => c.suggestions);
}

describe('US-73 AC25: the caution reaches the iPhone\'s answer', () => {
  it.each([false, true])('the table\'s cards carry caution true, every other card none (US storefront %s)', (isUS) => {
    const suggestions = sent(RECORDS.typical, isUS);
    for (const id of CAUTION_CARD_IDS) expect(suggestions.some((s) => s.id === id), id).toBe(true);
    for (const s of suggestions) {
      if (CAUTION_CARD_IDS.includes(s.id)) expect(s.caution, s.id).toBe(true);
      else expect('caution' in s, s.id).toBe(false);
    }
  });

  it('the protein card carries it with an eGFR of 50 or 40, and none with no eGFR', () => {
    const protein = (record: unknown) => sent(record).filter((s) => s.id === 'protein-target');
    for (const value of [50, 40]) {
      const cards = protein(addLabEgfr(baseRecord(), value));
      expect(cards.length, `eGFR ${value}`).toBeGreaterThan(0);
      for (const card of cards) expect(card.caution, `eGFR ${value}`).toBe(true);
    }
    const plain = protein(baseRecord());
    expect(plain.length).toBeGreaterThan(0);
    for (const card of plain) expect('caution' in card).toBe(false);
  });
});
