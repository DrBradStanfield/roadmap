// The plan's supplement and skin cards (untangle lead A2-2), moved verbatim from generateSuggestions
// (suggestions.ts), where they close the plan, with the US variants of two supplement cards' text.
import type { Suggestion, UsVariantCardId } from './types';
import { SUPPLEMENT_GUIDE, RETINOID_TEXT, firstSentence, D3_K2_ROLE, D3_K2_CLOTTING } from './card-wording-general';
import type { SuggestionContext } from './suggestions-context';

// Supplement card text, in pieces, so each US variant below is the card's own
// text minus what it drops, never a second copy (US-61 AC3).
export const BASE_K2 = 'If you take Warfarin (Coumadin, Marevan) or another vitamin K antagonist, check with your doctor or anticoagulation clinic before starting or stopping vitamin K2, because it can change your INR.';
const CREATINE_STRENGTH = 'One of the most-studied supplements: a meta-analysis found creatine (3–5 g/day) significantly increases muscle strength and lean mass with resistance training.';
const LUTEIN_PIGMENT = 'Lutein and zeaxanthin are the pigments of the macula, the part of the eye that sees fine detail. Trials show supplements raise macular pigment density.';
const LUTEIN_AREDS = 'In the AREDS trial, a formula containing beta-carotene slowed the progression of macular degeneration. In AREDS2, lutein and zeaxanthin worked as well as beta-carotene, without beta-carotene\'s lung cancer signal in former smokers.';
const TMG_HOMOCYSTEINE = 'TMG lowers blood homocysteine, according to a meta-analysis of randomized trials.';
const OMEGA3_HEART = 'A meta-analysis found omega-3 (EPA/DHA) reduces cardiovascular events and cardiac death.';
/** The omega-3 card's safety line (US-80: drawn first in the Omega-3 product card, and in the brand row's criteria). */
export const OMEGA3_SAFETY = 'If you have atrial fibrillation or take a blood thinner, check with your doctor first.';
const OMEGA3_DOSE = `Dr Brad thinks it is reasonable for adults to consider up to 1 g a day of EPA and DHA combined; atrial fibrillation risk rises slightly at that dose and more above it. ${OMEGA3_SAFETY}`;
const OMEGA3_BRAIN = 'In one trial (VITACOG), B vitamins slowed brain atrophy only with good omega-3 levels; another (FACIT) found the reverse. WHO\'s 2026 guideline recommends against omega-3 supplements to reduce the risk of cognitive decline and dementia in people without a diagnosed deficiency, a strong recommendation based on moderate-certainty evidence. It did not consider the omega-3 analyses of VITACOG or FACIT. It does not address omega-3 for heart health.';

/**
 * US variants of the supplement cards' text (US-61 AC3; US-80 AC9, the owner's rulings of 2026-12-21), keyed by card id.
 * Keep disease outcomes off cards beside a named product: each is the card's own text with sentences dropped.
 * Only the US product overlay (us-products.ts) reads them: generateSuggestions
 * never emits them, so the plan, chat, agents and the CLI stay the same in
 * every country. No product name here; the product line lives in us-products.ts.
 */
export const US_SUPPLEMENT_DESCRIPTIONS: Readonly<Partial<Record<UsVariantCardId, string>>> = {
  // Strength and lean mass only: no memory sentence.
  'supplement-creatine': CREATINE_STRENGTH,
  // Macular pigment only: no macular degeneration outcome.
  'supplement-lutein-zeaxanthin': LUTEIN_PIGMENT,
  // The COSMOS trial and the warfarin line: no cognition or memory finding.
  'supplement-micronutrient-base': `${firstSentence(SUPPLEMENT_GUIDE.COSMOS)} ${BASE_K2}`,
  // Strength and power only, no homocysteine; "it" names TMG so the sentence stands alone (owner's ruling G5).
  'supplement-tmg': 'Small trials suggest TMG may improve strength and power.',
  // A description only: every finding in these two is a disease outcome.
  'supplement-taurine': firstSentence(SUPPLEMENT_GUIDE.TAURINE),
  'supplement-lycopene': firstSentence(SUPPLEMENT_GUIDE.LYCOPENE),
  // What D3 and K2 do and the blood thinner line, no bone mineral density finding (US-80 AC9, 2026-12-21).
  'supplement-vitamin-d3-k2': `${D3_K2_ROLE} ${D3_K2_CLOTTING}`,
  // The dose view and its safety line, the atrial fibrillation clause kept (owner's ruling G7): no heart or brain outcome.
  'supplement-omega3': OMEGA3_DOSE,
};

/** The supplement cards, then the skin cards. */
export function buildSupplementSuggestions({ unitSystem }: Pick<SuggestionContext, 'unitSystem'>): Suggestion[] {
  const suggestions: Suggestion[] = [];

  // === Supplement suggestions (always shown) ===
  // Generic, evidence-based ingredient profiles — no product names, no links.
  // The US product overlay (US-61) adds its blocks on screen, never here.
  suggestions.push(
    {
      id: 'supplement-micronutrient-base',
      category: 'supplements',
      priority: 'info',
      title: 'Daily multivitamin-mineral',
      description: `${SUPPLEMENT_GUIDE.COSMOS} ${BASE_K2}`,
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
      id: 'supplement-vitamin-d3-k2',
      category: 'supplements',
      priority: 'info',
      title: 'Vitamin D3 and vitamin K2',
      description: SUPPLEMENT_GUIDE.VITAMIN_D3_K2,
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
      id: 'supplement-hyaluronic-acid',
      category: 'supplements',
      priority: 'info',
      title: 'Hyaluronic acid',
      description: SUPPLEMENT_GUIDE.HYALURONIC_ACID,
    },
    {
      id: 'supplement-lutein-zeaxanthin',
      category: 'supplements',
      priority: 'info',
      title: 'Lutein and zeaxanthin',
      description: `${LUTEIN_PIGMENT} ${LUTEIN_AREDS}`,
    },
    {
      id: 'supplement-lycopene',
      category: 'supplements',
      priority: 'info',
      title: 'Lycopene',
      description: SUPPLEMENT_GUIDE.LYCOPENE,
    },
    {
      id: 'supplement-tmg',
      category: 'supplements',
      priority: 'info',
      title: 'TMG (trimethylglycine)',
      description: `${TMG_HOMOCYSTEINE} Small trials suggest it may improve strength and power.`,
    },
    {
      id: 'supplement-taurine',
      category: 'supplements',
      priority: 'info',
      title: 'Taurine',
      description: SUPPLEMENT_GUIDE.TAURINE,
    },
    {
      id: 'supplement-omega3',
      category: 'supplements',
      priority: 'info',
      title: 'Omega-3',
      description: `${OMEGA3_HEART} ${OMEGA3_DOSE} ${OMEGA3_BRAIN}`,
    },
    {
      id: 'supplement-sleep',
      category: 'supplements',
      priority: 'info',
      title: 'Melatonin',
      description: SUPPLEMENT_GUIDE.MELATONIN,
    },
    {
      id: 'supplement-glycine',
      category: 'supplements',
      priority: 'info',
      title: 'Glycine',
      description: SUPPLEMENT_GUIDE.GLYCINE,
    },
    {
      id: 'supplement-magnesium',
      category: 'supplements',
      priority: 'info',
      title: 'Magnesium',
      description: SUPPLEMENT_GUIDE.MAGNESIUM,
    },
  );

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
