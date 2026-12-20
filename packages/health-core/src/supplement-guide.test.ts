// US-07 AC35. The same generic cards feed the two plans, the chat and get_plan.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SUPPLEMENT_GUIDE } from './card-wording-general';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { SUGGESTION_EVIDENCE } from './evidence';
import { getPlan } from './mcp-read-tools';
import { computePlan } from './plan';
import { planSections } from './plan-sections';
import { computeRecordPlan } from './record-plan';
import { withCautions } from './card-cautions';
import { addLabEgfr, baseRecord } from './record-plan.fixtures';
import type { Suggestion } from './types';
import { usListCards } from './us-list-cards.test-helpers';
import { US_SUPPLEMENT_DESCRIPTIONS } from './suggestions-supplements';

const cards: Suggestion[] = JSON.parse(readFileSync(new URL('./__fixtures__/supplement-cards.json', import.meta.url), 'utf8'));
const now = new Date('2026-12-18T00:00:00Z');
const supplements = (s: Pick<Suggestion, 'category'>) => s.category === 'supplements';

describe('US-07 AC35: supplement guide', () => {
  it.each([1970, undefined, 2016])('both plans and their sections agree for birth year %s with low eGFR', birthYear => {
    const file = addLabEgfr(baseRecord({ birthYear }), 30);
    // The record plan marks the cards whose text holds a safety line (US-73 AC25); the full plan carries no mark.
    for (const [plan, marked] of [[computePlan(file, now).results, cards], [computeRecordPlan(file, now)!, withCautions(cards)]] as const) {
      const expected = birthYear === 2016 ? [] : marked;
      expect(plan.suggestions.filter(supplements)).toEqual(expected);
      const sections = planSections(plan.suggestions);
      expect(sections.filter(s => s.key === 'supplements').flatMap(s => s.cards.map(c => c.suggestions))).toEqual(expected.map(c => [c]));
    }
  });

  it('keeps every card without a US text identical in the US list on both screens, including sources and no link (US-80 AC9)', () => {
    const result = computePlan(baseRecord(), now).results;
    for (const medium of ['web', 'ios'] as const) {
      const shown = usListCards(result.suggestions, result, medium).filter(supplements);
      const plain = cards.filter(c => !(c.id in US_SUPPLEMENT_DESCRIPTIONS));
      expect(plain.map(c => c.id)).toEqual(['supplement-vitamin-d3-k2', 'supplement-collagen', 'supplement-hyaluronic-acid', 'supplement-sleep', 'supplement-glycine', 'supplement-magnesium']);
      for (const card of plain) expect(shown.find(s => s.id === card.id)).toEqual(card);
      // Beside a product, the multivitamin, TMG, taurine, lycopene and omega-3 take their US text, as creatine and lutein do.
      for (const card of cards.filter(c => (c.id in US_SUPPLEMENT_DESCRIPTIONS) && shown.some(s => s.id === c.id))) {
        expect(shown.find(s => s.id === card.id)!.description).toBe(US_SUPPLEMENT_DESCRIPTIONS[card.id as keyof typeof US_SUPPLEMENT_DESCRIPTIONS]);
      }
    }
  });

  it('chat gets the generic words and get_plan carries the sources in both representations', () => {
    const profile = { sex: 'male' as const, heightCm: 178, birthYear: 1970 };
    const chat = JSON.parse(buildChatContextJson(chatContextOf(profile, 'si', [], [], []))!);
    expect(chat.currentSuggestions.filter(supplements)).toEqual(cards.map(({ id, category, priority, title, description }) =>
      ({ id, category, priority, title, description })));
    const answer = getPlan(baseRecord(), now.toISOString());
    if (answer.status !== 'ok') throw new Error(answer.text);
    const payload = JSON.parse(answer.text);
    expect(answer.data).toEqual(payload);
    expect(payload.suggestions.filter(supplements)).toEqual(cards.map(s => ({
      ...s, ingredients: s.ingredients ?? [], reason: null, guidelines: [],
    })));
  });

  it('the page cites the studies attached to each guide entry, in order', () => {
    const html = readFileSync(new URL('../../../roadmap_text.html', import.meta.url), 'utf8');
    const section = html.slice(html.indexOf('<h2 id="supplements">'), html.indexOf('<h3>Medications That I Take'));
    const base = section.split('<strong>Daily multivitamin-mineral</strong>')[1].split('</ul>')[0];
    expect(base).toContain("The World Health Organization's 2026 guideline on reducing the risk of cognitive decline and dementia recommends against vitamin B, vitamin E, omega-3 and multivitamin-mineral supplements");
    expect(base).toContain('it did not cite any of the COSMOS trials.[111]');
    expect(base).toContain("[166] Suggesting one daily is Dr Brad's view.");
    expect(SUGGESTION_EVIDENCE['supplement-micronutrient-base'].references.map(r => r.url)).toContain('https://doi.org/10.1002/alz.12767');
    expect(base.match(/\[[\d, ]+\]/g)).toEqual(['[167, 110]', '[110]', '[61]', '[110]', '[111]', '[166]', '[118]']);
    const sources = html.split('id="references"')[1].split('</ol>')[0].split(/<li\b/);
    const warning = 'If you take Warfarin (Coumadin, Marevan) or another vitamin K antagonist, check with your doctor or anticoagulation clinic before starting or stopping vitamin K2, because it can change your INR.';
    for (const text of Object.values(SUPPLEMENT_GUIDE)) {
      const description = text === SUPPLEMENT_GUIDE.COSMOS ? `${text} ${warning}` : text;
      const card = cards.find(s => s.description === description)!;
      expect(card, description).toBeDefined();
      expect(section).toContain('<strong>' + card.title + '</strong>');
      expect(section).toContain(text + '[');
      const numbers = section.split(text + '[')[1].split(']')[0].split(', ').map(Number);
      const refs = card.id === 'supplement-micronutrient-base' ? card.references!.slice(0, 2) : card.references!;
      expect(numbers).toHaveLength(refs.length);
      refs.forEach((ref, i) => expect(sources[numbers[i]]).toContain('href="' + ref.url + '"'));
    }
  });
});
