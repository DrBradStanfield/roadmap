// Which suggestion cards carry a safety line for a named group (US-73 AC25, owner's word 2026-12-21: "yes to the
// caution mark"). A closed card that carries one says CAUTION_WORDS under its title, on both clients, so the person
// knows to open it. One table, so one line changes it. card-cautions.test.ts keeps it honest against the cards' text.
import type { Suggestion } from './types';

/** The line a closed card with a caution shows under its title. The iPhone's copy is pinned to it
 *  (ios/engine/plan-card-words.test.ts). */
export const CAUTION_WORDS = 'Read before starting';

/** The cards whose text always holds a safety line for a named group. */
export const CAUTION_CARD_IDS: readonly string[] = [
  'supplement-micronutrient-base',
  'supplement-vitamin-d3-k2',
  'supplement-omega3',
  'skin-retinoid',
  'fiber',
];

/** The supplement list's product rows that carry the mark, by product word (US-80 AC11, the owner's list): never Sleep. */
export const CAUTION_PRODUCTS: readonly string[] = ['microvitamin_plus', 'microvitamin_capsules', 'omega3_whc', 'potassium_fiber_drink'];

/** The protein card carries one only in the kidney bands whose words ask the person to check with a doctor. */
export const PROTEIN_CAUTION_BANDS: readonly ('standard' | 'reduced' | 'low')[] = ['reduced', 'low'];

/** The record plan's cards with `caution` set on those in the table; the protein card sets its own by its band. */
export function withCautions(cards: Suggestion[]): Suggestion[] {
  return cards.map((card) => (CAUTION_CARD_IDS.includes(card.id) ? { ...card, caution: true } : card));
}
