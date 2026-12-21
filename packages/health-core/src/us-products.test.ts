/**
 * US-61: the two new supplement cards and the US variants. The engine stays
 * product-free in every country; only the US supplement list (us-products.ts,
 * tested in test/supplement-list.test.ts, US-80) names a product.
 */
import { describe, it, expect } from 'vitest';
import { generateSuggestions, US_SUPPLEMENT_DESCRIPTIONS } from './suggestions';
import { SUGGESTION_EVIDENCE, US_SUPPLEMENT_REFERENCES } from './evidence';
import { calculateHealthResults } from './calculations';
import { createEmptyFile } from './roadmap-file';
import { computePlan, renderJson } from './plan';
import { productSupplementMenu } from './us-products';
import type { HealthInputs } from './types';

const NOW = new Date('2026-10-31T12:00:00Z');
const SUPPLEMENT_IDS = [
  'supplement-micronutrient-base',
  'supplement-vitamin-d3-k2',
  'supplement-creatine',
  'supplement-collagen',
  'supplement-hyaluronic-acid',
  'supplement-lutein-zeaxanthin',
  'supplement-lycopene',
  'supplement-tmg',
  'supplement-taurine',
  'supplement-omega3',
  'supplement-sleep',
  'supplement-glycine',
  'supplement-magnesium',
];

function plan(inputs: HealthInputs, unitSystem: 'si' | 'conventional' = 'si') {
  const results = calculateHealthResults(inputs, unitSystem, undefined, undefined, undefined, NOW);
  return { results, suggestions: generateSuggestions(inputs, results, unitSystem) };
}
const adult: HealthInputs = { sex: 'male', heightCm: 178, weightKg: 80, birthYear: 1970, birthMonth: 5 };
// A very different adult: older woman, raised lipids, high BP, conventional units.
const other: HealthInputs = {
  sex: 'female', heightCm: 160, weightKg: 92, waistCm: 104, birthYear: 1950, birthMonth: 1,
  ldlC: 4.9, triglycerides: 2.6, hba1c: 50, systolicBp: 152, diastolicBp: 94,
};
const minor: HealthInputs = { sex: 'female', heightCm: 160, weightKg: 55, birthYear: 2012, birthMonth: 1 };
const PRODUCT_TEXT = /microvitamin|sleep by|drstanfield|dr brad/i;
const PRODUCT_NAMES = /microvitamin|sleep by|drstanfield/i;
/** Only omega-3 names Dr Brad on a supplement card (US-07 AC35). */
const DR_BRAD_VIEWS = /Dr Brad thinks it is reasonable for adults to consider/g;

describe('US-61 AC1: the two new supplement cards, in every market', () => {
  it('US-61 AC1: an adult gets lutein and zeaxanthin and TMG, beside the other supplement cards, with the final text', () => {
    const { suggestions } = plan(adult);
    expect(suggestions.filter((s) => s.category === 'supplements').map((s) => s.id)).toEqual(SUPPLEMENT_IDS);
    const lutein = suggestions.find((s) => s.id === 'supplement-lutein-zeaxanthin')!;
    expect(lutein).toMatchObject({ category: 'supplements', priority: 'info', title: 'Lutein and zeaxanthin' });
    expect(lutein.description).toBe('Lutein and zeaxanthin are the pigments of the macula, the part of the eye that sees fine detail. Trials show supplements raise macular pigment density. In the AREDS trial, a formula containing beta-carotene slowed the progression of macular degeneration. In AREDS2, lutein and zeaxanthin worked as well as beta-carotene, without beta-carotene\'s lung cancer signal in former smokers.');
    expect(lutein.references!.map((r) => r.url)).toEqual([
      'https://doi.org/10.1093/advances/nmab071',
      'https://doi.org/10.1001/archopht.119.10.1417',
      'https://doi.org/10.1001/jama.2013.4997',
      'https://doi.org/10.1001/jamaophthalmol.2022.1640',
    ]);
    const tmg = suggestions.find((s) => s.id === 'supplement-tmg')!;
    expect(tmg).toMatchObject({ category: 'supplements', priority: 'info', title: 'TMG (trimethylglycine)' });
    expect(tmg.description).toBe('TMG lowers blood homocysteine, according to a meta-analysis of randomized trials. Small trials suggest it may improve strength and power.');
    expect(tmg.references!.map((r) => r.label.split(' ')[0])).toEqual(['McRae', 'Lee', 'Pryor', 'Nobari']);
    expect(tmg.references!.at(-1)!.url).toBe('https://doi.org/10.1186/s12970-021-00464-y');
  });

  it('US-61 AC1: the lutein card never says adding lutein and zeaxanthin did not slow progression (Brad\'s AREDS2 framing)', () => {
    const text = `${plan(adult).suggestions.find((s) => s.id === 'supplement-lutein-zeaxanthin')!.description} ${SUGGESTION_EVIDENCE['supplement-lutein-zeaxanthin'].reason}`;
    expect(text).not.toMatch(/did not (significantly )?slow/i);
    expect(SUGGESTION_EVIDENCE['supplement-tmg'].reason).not.toMatch(/dementia|alzheimer/i);
    // Brad 2026-11-01: no cholesterol line and no dose caveat for TMG.
    expect(SUGGESTION_EVIDENCE['supplement-tmg'].reason).not.toMatch(/cholesterol/i);
    expect(SUGGESTION_EVIDENCE['supplement-lutein-zeaxanthin'].reason).toContain('slowed progression in people with intermediate macular degeneration, or advanced disease in one eye');
  });

  it('US-61 AC1: a known minor gets neither new card (adults only, like every supplement card)', () => {
    const ids = plan(minor).suggestions.map((s) => s.id);
    expect(ids).toEqual(['adults-only']);
  });
});

describe('US-61 AC2-AC3: engine output never carries a product or a US variant, in any country', () => {
  it('US-61 AC3: generateSuggestions emits no US text and no product name, for a US-like conventional-units adult', () => {
    for (const record of [adult, other]) {
      const { suggestions } = plan(record, 'conventional');
      expect(suggestions.map((s) => s.description)).not.toContain(US_SUPPLEMENT_DESCRIPTIONS['supplement-creatine']);
      const supplements = suggestions.filter((s) => s.category === 'supplements');
      expect(supplements.map((s) => `${s.title} ${s.description} ${JSON.stringify(s.references)}`).join(' ').replace(DR_BRAD_VIEWS, '')).not.toMatch(PRODUCT_TEXT);
      expect(supplements.find((s) => s.id === 'supplement-micronutrient-base')!.description).not.toMatch(/WHO|Dr Brad|guideline/);
    }
  });

  // supplement-guide.test.ts also checks the chat context and both get_plan representations.
  it('US-61 AC3: get_plan and the CLI (renderJson of computePlan) carry the generic supplement cards, with no product name and no US text', () => {
    const file = createEmptyFile({ deviceId: 'dev_us', now: '2026-10-01T00:00:00Z' });
    file.profile = { sex: 'male', heightCm: 178, birthYear: 1970, unitSystem: 'conventional', updatedAt: '2026-10-01T00:00:00Z', lamport: 1 };
    const json = renderJson(computePlan(file, NOW));
    for (const id of SUPPLEMENT_IDS) expect(json).toContain(`"${id}"`);
    // Product names only: the colorectal cards name Dr Brad's own screening advice (US-07 AC1h, Brad 2026-11-12).
    expect(json).not.toMatch(PRODUCT_NAMES);
    for (const text of Object.values(US_SUPPLEMENT_DESCRIPTIONS)) expect(json).not.toContain(text + '"');
  });

  it('US-61 AC3: no generated card ever carries a US variant as its text', () => {
    const descriptions = plan(adult).suggestions.map((s) => s.description);
    for (const text of Object.values(US_SUPPLEMENT_DESCRIPTIONS)) expect(descriptions).not.toContain(text);
  });

  it('US-61 AC3, US-80 AC9: each variant is its card\'s text minus what it drops, with no product name', () => {
    const full = new Map(plan(adult).suggestions.map((s) => [s.id, s]));
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-creatine']!).toBe('One of the most-studied supplements: a meta-analysis found creatine (3–5 g/day) significantly increases muscle strength and lean mass with resistance training.');
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-lutein-zeaxanthin']!).toBe('Lutein and zeaxanthin are the pigments of the macula, the part of the eye that sees fine detail. Trials show supplements raise macular pigment density.');
    // US-80 AC9: the five of the owner's ruling of 2026-12-21, as written in the spec's section B (G5, G6, G7).
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-micronutrient-base']!).toBe('COSMOS randomized 21,442 US adults (women aged 65 and over, men aged 60 and over) to a daily multivitamin-mineral supplement or a placebo. If you take Warfarin (Coumadin, Marevan) or another vitamin K antagonist, check with your doctor or anticoagulation clinic before starting or stopping vitamin K2, because it can change your INR.');
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-tmg']!).toBe('Small trials suggest TMG may improve strength and power.');
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-taurine']!).toBe('Taurine is an amino acid found in high amounts in heart muscle, skeletal muscle and the brain.');
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-lycopene']!).toBe('Lycopene is the red carotenoid in tomatoes.');
    // US-80 AC9 (2026-12-21): what D3 and K2 do and the blood thinner line, no bone mineral density finding.
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-vitamin-d3-k2']!).toBe('Vitamin D3 supports calcium absorption in the gut and plays a role in bone mineralization. Vitamin K2 activates osteocalcin, a protein that binds calcium in bone. MK-7 is the long-chain menaquinone form with the longest half-life of the K2 forms studied. Vitamin K2 can affect blood clotting, so anyone taking a blood thinner such as warfarin should speak to their doctor first.');
    expect(US_SUPPLEMENT_DESCRIPTIONS['supplement-omega3']!).toBe('Dr Brad thinks it is reasonable for adults to consider up to 1 g a day of EPA and DHA combined; atrial fibrillation risk rises slightly at that dose and more above it. If you have atrial fibrillation or take a blood thinner, check with your doctor first.');
    for (const [id, text] of Object.entries(US_SUPPLEMENT_DESCRIPTIONS)) {
      // Every sentence is the card's own; TMG's "it" names TMG so the sentence stands alone.
      const own = full.get(id)!.description.replace('Small trials suggest it may', 'Small trials suggest TMG may');
      for (const sentence of text!.split(/(?<=\.) /)) expect(own, `${id}: ${sentence}`).toContain(sentence);
      expect(text!.length, id).toBeLessThan(full.get(id)!.description.length);
      // Each kept reference is one the card cites.
      const cited = (SUGGESTION_EVIDENCE[id].references ?? []).map((r) => r.url);
      for (const r of US_SUPPLEMENT_REFERENCES[id as keyof typeof US_SUPPLEMENT_REFERENCES]!) expect(cited, `${id}: ${r.label}`).toContain(r.url);
    }
    expect(Object.values(US_SUPPLEMENT_DESCRIPTIONS).join(' ')).not.toMatch(PRODUCT_NAMES);
    expect(Object.values(US_SUPPLEMENT_DESCRIPTIONS).join(' ')).not.toMatch(/cognit|memory|dementia|homocysteine|blood pressure|cholesterol|glucose|cardiovascular|cardiac death|macular degeneration|bone mineral density/i);
    expect(US_SUPPLEMENT_REFERENCES['supplement-creatine']!.map((r) => r.label.split(' ')[0])).toEqual(['Kreider']);
    expect(US_SUPPLEMENT_REFERENCES['supplement-lutein-zeaxanthin']!.map((r) => r.label)).not.toContainEqual(expect.stringMatching(/AREDS|macular degeneration/i));
    const labels = (id: keyof typeof US_SUPPLEMENT_REFERENCES) => US_SUPPLEMENT_REFERENCES[id]!.map((r) => r.label.split(/[ ,]/)[0]);
    expect(labels('supplement-micronutrient-base')).toEqual(['COSMOS', 'Theuwissen', 'USPSTF']);
    expect(labels('supplement-tmg')).toEqual(['Lee', 'Pryor', 'Nobari']);
    expect(labels('supplement-taurine')).toEqual([]);
    expect(labels('supplement-lycopene')).toEqual([]);
    expect(labels('supplement-omega3')).toEqual(['Gencer']);
    expect(labels('supplement-vitamin-d3-k2')).toEqual(['Theuwissen']);
    expect(Object.keys(US_SUPPLEMENT_REFERENCES).sort()).toEqual(Object.keys(US_SUPPLEMENT_DESCRIPTIONS).sort());
  });
});

describe('US-61 AC8: product links', () => {
  it('carry utm_source=health-tool and the medium, web or ios', () => {
    const links = (medium: 'web' | 'ios') => productSupplementMenu(plan(adult).suggestions, { results: plan(adult).results, market: 'US', posture: 'doctor', medium, drinkWarning: { eGFR: undefined, potassiumMedicine: false } })!
      .rows.map((r) => r.product?.link?.url);
    expect(links('web')[0]).toBe('https://microvitamin.com/products/microvitamin-plus?utm_source=health-tool&utm_medium=web');
    expect(links('ios')[2]).toBe('https://microvitamin.com/products/sleep?utm_source=health-tool&utm_medium=ios');
  });
});
