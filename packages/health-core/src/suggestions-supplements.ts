// The plan's supplement and skin cards (untangle lead A2-2), moved verbatim from generateSuggestions
// (suggestions.ts), where they close the plan, with the US variants of three supplement cards' text.
import type { Suggestion, UsProductCardId } from './types';
import { MULTIVITAMIN_VIEW, MULTIVITAMIN_VIEW_US, RETINOID_TEXT } from './card-wording-general';
import type { SuggestionContext } from './suggestions-context';

// Supplement card text, in pieces, so each US variant below is the card's own
// text minus what it drops, never a second copy (US-61 AC3). Each ends with the doctor line (US-07 AC17).
const discuss = (text: string) => `${text} Whether it suits you is worth discussing with your doctor or pharmacist.`;
const BASE_COSMOS = 'A meta-analysis of three COSMOS trial sub-studies (2024) found that a daily multivitamin improved global cognition and episodic memory in older adults. This suggests broad micronutrient support may benefit brain health alongside filling common dietary gaps.';
const BASE_WHO = 'The WHO\'s 2026 dementia guideline recommends against vitamin B, vitamin E, omega-3 and multivitamin-mineral supplements to reduce the risk of cognitive decline and dementia in people without a diagnosed deficiency, a strong recommendation based on moderate-certainty evidence. It kept its earlier recommendation without reassessing supplements, and did not cite the COSMOS trials.';
const BASE_K2 = 'If you take Warfarin (Coumadin, Marevan) or another vitamin K antagonist, check with your doctor or anticoagulation clinic before starting or stopping vitamin K2, because it can change your INR.';
const CREATINE_STRENGTH = 'One of the most-studied supplements: a meta-analysis found creatine (3–5 g/day) significantly increases muscle strength and lean mass with resistance training.';
const LUTEIN_PIGMENT = 'Lutein and zeaxanthin are the pigments of the macula, the part of the eye that sees fine detail. Trials show supplements raise macular pigment density.';
const LUTEIN_AREDS = 'In the AREDS trial, a formula containing beta-carotene slowed the progression of macular degeneration. In AREDS2, lutein and zeaxanthin worked as well as beta-carotene, without beta-carotene\'s lung cancer signal in former smokers.';

/**
 * US variants of three supplement cards' text (US-61 AC3), keyed by card id.
 * Only the US product overlay (us-products.ts) reads them: generateSuggestions
 * never emits them, so the plan, chat, agents and the CLI stay the same in
 * every country. No product name here; the product line lives in us-products.ts.
 */
export const US_SUPPLEMENT_DESCRIPTIONS: Readonly<Partial<Record<UsProductCardId, string>>> = {
  // No WHO dementia sentences (a disease outcome beside a named product).
  'supplement-micronutrient-base': discuss(`${BASE_COSMOS} ${MULTIVITAMIN_VIEW_US} ${BASE_K2}`),
  // Strength and lean mass only: no memory sentence.
  'supplement-creatine': discuss(CREATINE_STRENGTH),
  // Macular pigment only: no macular degeneration outcome.
  'supplement-lutein-zeaxanthin': discuss(LUTEIN_PIGMENT),
};

/** The supplement cards, then the skin cards. */
export function buildSupplementSuggestions({ unitSystem }: Pick<SuggestionContext, 'unitSystem'>): Suggestion[] {
  const suggestions: Suggestion[] = [];

  // === Supplement suggestions (always shown) ===
  // Generic, evidence-based ingredient profiles — no product names, no links.
  // The US product overlay (US-61) adds its blocks on screen, never here.
  suggestions.push(...([
    {
      id: 'supplement-micronutrient-base',
      category: 'supplements',
      priority: 'info',
      title: 'Micronutrient base',
      description: `${BASE_COSMOS} ${BASE_WHO} ${BASE_K2} ${MULTIVITAMIN_VIEW}`,
      ingredients: [
        'Methylated B-complex',
        'Vitamin D3 with K2',
        'Magnesium taurate',
        'Trace minerals in glycinate form',
        'Lutein and zeaxanthin',
        'TMG (trimethylglycine)',
        'Lycopene',
      ],
    },
    {
      id: 'supplement-creatine',
      category: 'supplements',
      priority: 'info',
      title: 'Creatine',
      description: `${CREATINE_STRENGTH} There is also an interesting signal that it may help memory, another possible benefit; formal reviews are mixed, with the clearest benefit in older adults.`,
    },
    {
      id: 'supplement-collagen',
      category: 'supplements',
      priority: 'info',
      title: 'Collagen peptides',
      description: 'Collagen peptides may improve skin hydration and elasticity (Batool 2026).',
    },
    {
      id: 'supplement-lutein-zeaxanthin',
      category: 'supplements',
      priority: 'info',
      title: 'Lutein and zeaxanthin',
      description: `${LUTEIN_PIGMENT} ${LUTEIN_AREDS}`,
    },
    {
      id: 'supplement-tmg',
      category: 'supplements',
      priority: 'info',
      title: 'TMG (trimethylglycine)',
      description: 'TMG lowers blood homocysteine, according to a meta-analysis of randomized trials. Small trials suggest it may improve strength and power.',
    },
    {
      id: 'supplement-omega3',
      category: 'supplements',
      priority: 'info',
      title: 'Omega-3',
      description: 'A meta-analysis found omega-3 (EPA/DHA) reduces cardiovascular events and cardiac death. Dr Brad thinks it is reasonable for adults to consider up to 1 g a day of EPA and DHA combined; atrial fibrillation risk rises slightly at that dose and more above it. If you have atrial fibrillation or take a blood thinner, check with your doctor first. In one trial (VITACOG), B vitamins slowed brain atrophy only with good omega-3 levels; another (FACIT) found the reverse. WHO\'s 2026 guideline recommends against omega-3 supplements to reduce the risk of cognitive decline and dementia in people without a diagnosed deficiency, a strong recommendation based on moderate-certainty evidence. It did not consider the omega-3 analyses of VITACOG or FACIT. It does not address omega-3 for heart health.',
    },
    {
      id: 'supplement-sleep',
      category: 'supplements',
      priority: 'info',
      title: 'Sleep support',
      description: 'An umbrella review of meta-analyses found melatonin may reduce the time taken to fall asleep and may improve sleep quality, with a good safety profile — useful as part of a good sleep-hygiene routine.',
      ingredients: [
        'Low-dose melatonin',
        'Glycine',
        'Magnesium glycinate',
      ],
    },
  ] satisfies Suggestion[]).map((card) => ({ ...card, description: discuss(card.description) })));

  // === Skin health suggestions (adults, like the whole plan) ===
  suggestions.push(
    {
      id: 'skin-moisturizer',
      category: 'skin',
      priority: 'info',
      title: 'Daily moisturizer with ceramides',
      description: 'Use a moisturizer containing ceramides and nicotinamide (vitamin B3) daily. Ceramides restore the skin barrier and reduce wrinkles, while nicotinamide improves hydration and reduces pigmentation.',
      link: 'https://amzn.to/47pGGmj',
    },
    {
      id: 'skin-sunscreen',
      category: 'skin',
      priority: 'info',
      title: 'Daily broad-spectrum sunscreen',
      description: unitSystem === 'conventional'
        ? 'Apply broad-spectrum SPF 50+ sunscreen daily to exposed skin. In the US, CeraVe 100% Mineral Sunscreen SPF 50 is a good option — mineral filters (zinc oxide, titanium dioxide) are FDA-recognized as safe and effective with no systemic absorption.'
        : 'Apply broad-spectrum SPF 50+ sunscreen daily to exposed skin. Beauty of Joseon Relief Sun SPF50+ PA++++ uses newer-generation chemical filters (Tinosorb S, Uvinul A Plus) that are photostable and do not absorb into the bloodstream.',
      link: unitSystem === 'conventional'
        ? 'https://www.amazon.com/Mineral-Sunscreen-Titanium-Dioxide-Sensitive/dp/B07KLY4RYG'
        : 'https://beautyofjoseon.com/products/relief-sun-rice-probiotics',
    },
    {
      id: 'skin-retinoid',
      category: 'skin',
      priority: 'info',
      title: 'Topical retinoid',
      description: RETINOID_TEXT,
    },
    {
      id: 'skin-advanced',
      category: 'skin',
      priority: 'info',
      title: 'Advanced skin treatments',
      description: 'Options for further skin rejuvenation include red light therapy (LED, 630–850nm), fractional laser resurfacing, intense pulsed light (IPL) for pigmentation, and microneedling for collagen induction. Discuss them with your doctor.',
    },
  );

  return suggestions;
}
