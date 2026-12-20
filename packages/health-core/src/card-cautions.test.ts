// US-73 AC25: a card whose text holds a safety line for a named group carries `caution`, from one table
// (card-cautions.ts), and the protein card from the kidney band that picks its words. The guard keeps the table honest:
// every flagged card's shipped text names a doctor or says "must not", and every unflagged card whose text holds a
// safety-shaped sentence is in an allow-list with its reason, so a new sentence in one of the listed shapes cannot ship unflagged unnoticed.
import { describe, expect, it } from 'vitest';
import { CAUTION_CARD_IDS, CAUTION_WORDS, withCautions } from './card-cautions';
import { planSections } from './plan-sections';
import { computeRecordPlan } from './record-plan';
import { addLabEgfr, baseRecord, recordGrid } from './record-plan.fixtures';
import type { RoadmapFile } from './roadmap-file';
import type { Suggestion } from './types';
import { usProductSections } from './us-products';

const NOW = new Date('2026-09-01T00:00:00Z');

/** Every record the guard reads: the kidney grid, both sexes at every third year of age in both unit systems, a smoker. */
function records(): RoadmapFile[] {
  const files = recordGrid().map(([, file]) => file);
  for (const unitSystem of ['si', 'conventional'] as const) {
    for (const sex of ['male', 'female'] as const) {
      for (let year = 1930; year <= 2008; year += 3) files.push(baseRecord({ sex, birthYear: year, birthMonth: 1, unitSystem }));
    }
  }
  const smoker = baseRecord({ birthYear: 1960 });
  files.push({ ...smoker, screenings: { ...smoker.screenings, lungSmokingHistory: 'current_smoker', lungPackYears: 25 } });
  return files;
}

/** Every card as shipped: the record plan's, and the US overlay's text on the same cards. */
function shippedCards(): Suggestion[] {
  return records().flatMap((file) => {
    const plan = computeRecordPlan(file, NOW);
    if (!plan) return [];
    const us = usProductSections(planSections(plan.suggestions), plan.measures, true, 'web') ?? [];
    return [...plan.suggestions, ...us.flatMap((s) => s.cards.flatMap((c) => c.suggestions))];
  });
}

const CARDS = shippedCards();
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/);
const SAFETY_SENTENCE = /\bdoctor\b|\bmust not\b/i;
const SAFETY_SHAPED = /(?:check|speak|talk) (?:to|with) (?:your|their) doctor|ask your doctor|discuss\b[^.]*?\bwith your doctor|consult|pharmacist|must not|should not|do not (?:take|use)|avoid (?:if|during)|pregnan|blood thinner/i;

/** The unflagged cards whose text holds a safety-shaped sentence, each with the reason it carries no caution. A card
 *  that newly matches fails the guard until someone flags it (CAUTION_CARD_IDS) or adds it here with a reason. */
const UNFLAGGED_ALLOWED: Record<string, string> = {
  'adults-only': 'the notice shown to a person under 18; it is the whole card, not a line inside a suggestion',
  'skin-advanced': 'lists treatments to talk over with a doctor; no named group must hold back',
  'screening-colorectal': 'a screening decision made with a doctor, not a safety line for a group',
  'screening-breast': 'a screening decision made with a doctor, not a safety line for a group',
  'screening-cervical': 'a screening decision made with a doctor, not a safety line for a group',
  'screening-prostate': 'a screening decision made with a doctor, not a safety line for a group',
  'screening-dexa': 'a screening decision made with a doctor, not a safety line for a group',
  'screening-endometrial': 'a screening decision made with a doctor, not a safety line for a group',
  'screening-lung': 'a screening decision made with a doctor, not a safety line for a group',
};

const unflaggedMatches = [...new Set(CARDS.filter((c) => !c.caution && SAFETY_SHAPED.test(c.description)).map((c) => c.id))].sort();

describe('US-73 AC25: the caution table', () => {
  it('the words are the approved ones', () => {
    expect(CAUTION_WORDS).toBe('Read before starting');
  });

  it('every id in the table is a card the record plan ships, and each carries the caution wherever it shows', () => {
    for (const id of CAUTION_CARD_IDS) {
      const shown = CARDS.filter((c) => c.id === id);
      expect(shown.length, id).toBeGreaterThan(0);
      expect(shown.every((c) => c.caution === true), id).toBe(true);
    }
  });

  it('melatonin, lutein and zeaxanthin and the adults-only card carry none', () => {
    const minor = computeRecordPlan(baseRecord({ birthYear: 2012, birthMonth: 5 }), NOW)!;
    const ids = ['supplement-sleep', 'supplement-lutein-zeaxanthin'];
    const cards = [...CARDS.filter((c) => ids.includes(c.id)), ...minor.suggestions.filter((c) => c.id === 'adults-only')];
    expect(new Set(cards.map((c) => c.id))).toEqual(new Set([...ids, 'adults-only']));
    for (const card of cards) expect(card.caution, card.id).toBeUndefined();
  });

  it('the protein card carries it only in the two reduced-kidney-function bands', () => {
    const protein = (file: RoadmapFile) => computeRecordPlan(file, NOW)!.suggestions.find((c) => c.id === 'protein-target')!;
    expect(protein(baseRecord()).caution).toBeUndefined();
    expect(protein(addLabEgfr(baseRecord(), 75)).caution).toBeUndefined();
    expect(protein(addLabEgfr(baseRecord(), 50)).caution).toBe(true); // reduced: 45 to 59
    expect(protein(addLabEgfr(baseRecord(), 40)).caution).toBe(true); // low: below 45
    // A printed limit cannot pick the reduced band, so it keeps the standard words and no caution.
    expect(protein(addLabEgfr(baseRecord(), 45, '>')).caution).toBeUndefined();
    // Across the grid: the caution exactly where the words ask the person to check with a doctor.
    for (const card of CARDS.filter((c) => c.id === 'protein-target')) {
      expect(card.caution === true, card.description).toBe(/Ask your doctor/.test(card.description));
    }
  });

  it('withCautions marks the table\'s ids and leaves every other card as it was', () => {
    const plain: Suggestion = { id: 'low-salt', category: 'nutrition', priority: 'info', title: 'T', description: 'D' };
    const marked = withCautions([plain, { ...plain, id: 'fiber' }]);
    expect(marked[0]).toBe(plain);
    expect(marked[1]).toEqual({ ...plain, id: 'fiber', caution: true });
  });

  it('the lipid diet carries it, as fiber does: its text holds a line for people with IBS or IBD (owner\'s word 2026-12-21)', () => {
    const lipid = CARDS.filter((c) => c.id === 'lipid-diet');
    expect(lipid.length).toBeGreaterThan(0);
    for (const card of lipid) expect(card.caution, card.description).toBe(true);
  });
});

describe('US-73 AC25: the guard on the cards\' text', () => {
  it('every flagged card\'s shipped text, in every market and the US overlay, holds a sentence naming a doctor or saying "must not"', () => {
    const flagged = CARDS.filter((c) => c.caution);
    expect(flagged.length).toBeGreaterThan(0);
    for (const card of flagged) expect(sentences(card.description).some((s) => SAFETY_SENTENCE.test(s)), `${card.id}: ${card.description}`).toBe(true);
  });

  it(`the unflagged cards with a safety-shaped sentence are exactly the allow-list: ${unflaggedMatches.join(', ')}`, () => {
    expect(unflaggedMatches).toEqual(Object.keys(UNFLAGGED_ALLOWED).sort());
    for (const reason of Object.values(UNFLAGGED_ALLOWED)) expect(reason.length).toBeGreaterThan(0);
  });
});
