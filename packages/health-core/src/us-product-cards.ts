// Import only from us-products.ts so the GitHub Pages build never bundles US product copy.
// Use docs/products.md for product facts. Cite each study beside its finding.
import type { SuggestionReference } from './types';
import type { SupplementPoint } from './supplement-list';
import { BASE_K2, OMEGA3_SAFETY } from './suggestions-supplements';

// Values must match the server schema for product_events.product. The drink sends no usage event.
export const US_PRODUCT_WORDS = ['microvitamin_plus', 'microvitamin_capsules', 'sleep', 'omega3_whc'] as const;
export type UsProduct = typeof US_PRODUCT_WORDS[number];
type ProductWord = UsProduct | 'potassium_fiber_drink';

// `product_` prefix avoids colliding with add-list keys and `custom_` keys.
const saveKey = <P extends ProductWord>(product: P) => `product_${product}` as const;

// A null cardId means a label with no explainer.
export interface InsideRow { title: string; cardId: string | null; note?: string }

export interface ProductWords {
  // Usage events carry product. A tick saves key and name.
  product: UsProduct;
  key: string;
  name: string;
  line: string;
  // The web serves this file beside the bundle. iOS uses its stem as the asset name.
  image: string;
  // Show the approved ingredient safety lines first and verbatim.
  safety: readonly string[];
  headline: string | null;
  subline: string | null;
  points: SupplementPoint[];
  lines: string[];
  button: string;
  // Bare microvitamin.com URL, without UTM parameters.
  url: string;
  inside: InsideRow[];
}

const ref = (label: string, url: string): SuggestionReference => ({ label, url });
const KREIDER = ref('Kreider 2017 – ISSN position stand: creatine safety & efficacy (J Int Soc Sports Nutr)', 'https://doi.org/10.1186/s12970-017-0173-z');
const MICHELOTTI = ref('Michelotti et al., Eur J Dermatol 2021', 'https://doi.org/10.1684/ejd.2021.4176');
const BATOOL = ref('Batool 2026 – Oral collagen peptides & skin: meta-analysis (J Cosmet Dermatol)', 'https://doi.org/10.1111/jocd.71041');
const BJELAKOVIC = ref('Bjelakovic et al., Cochrane 2012', 'https://doi.org/10.1002/14651858.CD007176.pub2');
const WALLACE = ref('Wallace & Fulgoni, Nutrients 2017', 'https://pubmed.ncbi.nlm.nih.gov/28783055/');
const CHOLEWA = ref('Cholewa et al., J Int Soc Sports Nutr 2013', 'https://doi.org/10.1186/1550-2783-10-39');
const ZHDANOVA = ref('Zhdanova et al., 2001', 'https://doi.org/10.1210/jcem.86.10.7901');
const GLYCINE_TRIALS = [
  ref('Inagawa et al., 2006', 'https://doi.org/10.1111/j.1479-8425.2006.00193.x'),
  ref('Yamadera et al., 2007', 'https://doi.org/10.1111/j.1479-8425.2007.00262.x'),
  ref('Bannai et al., 2012', 'https://doi.org/10.3389/fneur.2012.00061'),
];
const SCHUSTER = ref('Schuster et al., Nat Sci Sleep 2025', 'https://doi.org/10.2147/NSS.S524348');

const BASE = 'supplement-micronutrient-base';

export const POWDER: ProductWords = {
  product: 'microvitamin_plus',
  key: saveKey('microvitamin_plus'),
  name: 'MicroVitamin+ Powder',
  line: 'A multivitamin and mineral with creatine, collagen, fiber and taurine, in one scoop.',
  image: 'supplement-powder.png',
  safety: [BASE_K2],
  headline: 'Doses chosen to match the research',
  subline: 'Creatine at the 5 g dose trials use, hyaluronic acid at a trial\'s 200 mg, and 28 more ingredients in one scoop.',
  points: [
    { text: 'Creatine 5 g, the dose trials use. It supports muscle strength with resistance training.', sources: [KREIDER] },
    { text: 'Hyaluronic acid 200 mg. At that dose, a 28-day trial in 60 women raised skin hydration 10.6%.', sources: [MICHELOTTI] },
    { text: 'Collagen peptides 10 g, within the 0.5 to 10 g a day that trials used. Collagen peptides may support skin hydration and elasticity.', sources: [BATOOL] },
  ],
  lines: [],
  button: 'See MicroVitamin+',
  url: 'https://microvitamin.com/products/microvitamin-plus',
  inside: [
    { title: 'Creatine monohydrate, 5 g', cardId: 'supplement-creatine' },
    { title: 'Hyaluronic acid, 200 mg', cardId: 'supplement-hyaluronic-acid' },
    { title: 'Lutein 10 mg and zeaxanthin 2 mg', cardId: 'supplement-lutein-zeaxanthin' },
    { title: 'Collagen peptides, 10 g', cardId: 'supplement-collagen' },
    { title: 'Vitamin D3 25 mcg (1,000 IU) and vitamin K2 90 mcg', cardId: 'supplement-vitamin-d3-k2' },
    // Keep the approved Powder note verbatim.
    { title: 'Multivitamin-mineral core', cardId: BASE, note: 'COSMOS tested a standard multivitamin (Centrum Silver), not MicroVitamin+. It is the trial that led Dr Brad to create MicroVitamin+, which uses doses close to daily needs rather than megadoses.' },
    // Count taurine once. The Powder contains it only as magnesium taurinate.
    { title: 'Taurine 2.09 g, from 224 mg of magnesium as taurinate', cardId: 'supplement-taurine' },
    { title: 'TMG, 500 mg', cardId: 'supplement-tmg' },
    { title: 'CDP-choline, 500 mg', cardId: null },
    { title: 'Lycopene, 10 mg', cardId: 'supplement-lycopene' },
    // No benefit claim is approved here for 5 g of acacia fiber.
    { title: 'Acacia fiber, 5 g', cardId: null },
  ],
};

export const CAPSULES: ProductWords = {
  product: 'microvitamin_capsules',
  key: saveKey('microvitamin_capsules'),
  name: 'MicroVitamin Capsules',
  line: 'A multivitamin and mineral, five capsules a day.',
  image: 'supplement-capsules.png',
  safety: [BASE_K2],
  headline: 'What the trials support, and what they don\'t',
  subline: '25 ingredients, most at 100% of the Daily Value, with vitamins A and E left out on the evidence.',
  points: [
    { text: 'No vitamin A or E. A 78-trial review linked vitamin E and beta-carotene to more deaths.', sources: [BJELAKOVIC] },
    { text: 'CDP-choline 500 mg gives about 100 mg of choline. Only 8% of US adults get enough from food.', sources: [WALLACE] },
    { text: 'TMG 500 mg. The exercise trials TMG is best known for used 2.5 g a day, five times the 500 mg here, so their results don\'t apply to this dose.', sources: [CHOLEWA] },
  ],
  // Show the same Powder reference to all US adults regardless of ticks.
  lines: ['Creatine, collagen and fiber are not in the capsules. MicroVitamin+ Powder has all three in one scoop. It has the same 25 core ingredients, with more magnesium. Take the Powder or the Capsules, not both.'],
  button: 'See MicroVitamin',
  url: 'https://microvitamin.com/products/microvitamin',
  inside: [
    { title: 'Hyaluronic acid, 200 mg', cardId: 'supplement-hyaluronic-acid' },
    { title: 'Lutein 10 mg and zeaxanthin 2 mg', cardId: 'supplement-lutein-zeaxanthin' },
    { title: 'Vitamin D3 1,000 IU and vitamin K2 90 mcg', cardId: 'supplement-vitamin-d3-k2' },
    { title: 'CDP-choline, 500 mg', cardId: null },
    // Keep the approved Capsules note verbatim.
    { title: 'Multivitamin-mineral core', cardId: BASE, note: 'COSMOS tested a standard multivitamin (Centrum Silver), not MicroVitamin. It is the trial that led Dr Brad to create MicroVitamin, which uses doses close to daily needs rather than megadoses.' },
    { title: 'Magnesium 150 mg, as taurate', cardId: 'supplement-magnesium' },
    { title: 'TMG, 500 mg', cardId: 'supplement-tmg' },
    { title: 'Lycopene, 10 mg', cardId: 'supplement-lycopene' },
    { title: 'Boron, 3 mg', cardId: null },
  ],
};

// Dr Brad’s rule for the Sleep card excludes a melatonin safety line.
export const SLEEP: ProductWords = {
  product: 'sleep',
  key: saveKey('sleep'),
  name: 'Sleep',
  line: 'Low-dose melatonin with glycine and magnesium.',
  image: 'supplement-sleep.png',
  safety: [],
  headline: 'A low melatonin dose, chosen from the studies',
  subline: '0.8 mg of 8-hour sustained-release melatonin, with glycine and magnesium. No morning grogginess, and non-habit-forming.',
  points: [
    { text: 'Melatonin 0.8 mg. In adults over 50, 3 mg kept melatonin raised into daylight.', sources: [ZHDANOVA] },
    { text: 'Glycine 2,400 mg. Three small trials at 3 g: better-rated sleep, less next-day tiredness.', sources: GLYCINE_TRIALS },
    { text: 'Magnesium 126 mg, as bisglycinate. A trial of 250 mg in 155 adults found a small gain on a sleep questionnaire.', sources: [SCHUSTER] },
  ],
  lines: [],
  button: 'See Sleep',
  url: 'https://microvitamin.com/products/sleep',
  inside: [
    { title: 'Melatonin, 0.8 mg', cardId: 'supplement-sleep' },
    { title: 'Glycine, 2,400 mg', cardId: 'supplement-glycine' },
    { title: 'Magnesium 126 mg, as bisglycinate', cardId: 'supplement-magnesium' },
  ],
};

export const OMEGA3 = {
  product: 'omega3_whc',
  key: saveKey('omega3_whc'),
  name: 'WHC UnoCardio 1000',
  title: 'Omega-3 (WHC UnoCardio 1000)',
  line: 'The fish oil Dr Brad takes. He does not sell an omega-3.',
  image: 'supplement-omega3.jpg',
  safety: [OMEGA3_SAFETY],
  // Show this link on the web only.
  link: { label: 'WHC UnoCardio 1000 on Amazon', url: 'https://amzn.to/3DslHpb' },
  linkNote: 'Brad earns a small commission through this Amazon link.',
} as const;

// On microvitamin.com, give EPA and DHA criteria without a brand or link.
export const OMEGA3_BRAND = {
  key: 'omega3',
  name: 'Omega-3 (EPA and DHA)',
  criteria: `Choose a fish oil that lists the EPA and DHA in each serving. Up to 1 g a day of the two combined is a common upper amount. ${OMEGA3_SAFETY}`,
} as const;

// Describe nutrient content only. Never add a health claim.
export const DRINK = {
  product: 'potassium_fiber_drink',
  key: saveKey('potassium_fiber_drink'),
  name: 'Potassium Fiber Drink',
  button: 'See the drink',
  image: 'supplement-fiber-drink.jpg',
  // Keep the full store warning verbatim. Never shorten it.
  safety: [
    'Contains 500 mg of added potassium per serving (1,000 mg at the two-scoop daily maximum). Talk to your doctor before using this product if you have kidney disease, if you have been told to limit potassium, or if you take an angiotensin converting enzyme inhibitor (often called an ACE inhibitor), an angiotensin receptor blocker, a potassium-sparing diuretic, or any other potassium supplement. Not for children. Keep out of reach of children. If you are pregnant or breastfeeding, ask your doctor first.',
  ],
  lines: [
    'Each scoop has 8 g of fiber (29% of the Daily Value) and 500 mg of potassium (11% of the Daily Value).',
    'Brad Stanfield owns the company that sells this drink and profits from its sale.',
  ],
  usUrl: 'https://microvitamin.com/products/potassium-fiber-drink',
  url: 'https://potassiumfiber.com',
} as const;

// Show these rows only while Capsules is ticked. Never name a product here.
export const NOT_IN_CAPSULES = { title: 'Not in the capsules', keys: [['creatine', 'supplement-creatine'], ['collagen', 'supplement-collagen'], ['fiber', 'fiber']] } as const;

export const US_LIST_OWNERSHIP_LINE = 'Brad Stanfield founded and owns the company that sells MicroVitamin+, MicroVitamin, Sleep and the Potassium Fiber Drink, and profits from their sale.';

// On iOS, include this in the My health disclaimer for US adults only. The web footer already has it.
export const FDA_LINE = 'These statements have not been evaluated by the Food and Drug Administration. These products are not intended to diagnose, treat, cure, or prevent any disease.';
