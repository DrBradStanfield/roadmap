/**
 * Evidence for the general cards: who the plan is for, nutrition, exercise, sleep,
 * waist and blood pressure measuring, supplements and skin. evidence.ts joins these
 * maps into SUGGESTION_EVIDENCE in its key order. This file imports no other family.
 *
 * iPhone record build (US-77, health_roadmap_algorithm.md section 14, roadmap_text.html "On the iPhone App"): the
 * record plan reads these maps and adds its own, built from the entries here and the references the repo records:
 * RECORD_ALCOHOL_EVIDENCE, RECORD_SLEEP_FITNESS_EVIDENCE and RECORD_SHORTER_REASONS in
 * suggestions-lifestyle-always.ts, and each screening authority's statement and references in record-screening.ts.
 * The cool-room, dark-room and light-evening sleep cards carry no reason.
 */
import { SUPPLEMENT_GUIDE } from './card-wording-general';
import type { UsVariantCardId } from './types';
import type { SuggestionEvidence, SuggestionReference } from './evidence';

export const REFS_PROTEIN: SuggestionReference[] = [
  { label: 'Naghshi 2020 – Protein & all-cause mortality (BMJ meta-analysis)', url: 'https://doi.org/10.1136/bmj.m2412' },
  { label: 'Morton 2018 – Protein & muscle gains (Br J Sports Med meta-analysis)', url: 'https://doi.org/10.1136/bjsports-2017-097608' },
  { label: 'Jäger 2017 – ISSN position stand: protein & exercise', url: 'https://doi.org/10.1186/s12970-017-0177-8' },
  { label: 'Tagawa 2021 – Protein dose-response for muscle mass (Nutr Rev)', url: 'https://doi.org/10.1093/nutrit/nuaa104' },
];

export const REFS_SODIUM: SuggestionReference[] = [
  { label: 'Filippini 2021 – Sodium reduction & blood pressure (Circulation)', url: 'https://doi.org/10.1161/CIRCULATIONAHA.120.050371' },
  { label: 'Huang 2020 – Dietary sodium reduction & BP (BMJ)', url: 'https://doi.org/10.1136/bmj.m315' },
];

const REF_BP_2017: SuggestionReference = { label: 'Whelton 2017 – ACC/AHA Blood Pressure Guideline (Hypertension)', url: 'https://doi.org/10.1161/HYP.0000000000000065' };

export const REFS_BP_LIFESTYLE: SuggestionReference[] = [
  { label: 'Charchar 2023 – ISH lifestyle management of hypertension', url: 'https://doi.org/10.1097/HJH.0000000000003563' },
];

const REFS_EXERCISE: SuggestionReference[] = [
  { label: 'Bull 2020 – WHO guidelines on physical activity and sedentary behaviour (Br J Sports Med)', url: 'https://doi.org/10.1136/bjsports-2020-102955' },
  { label: 'Piercy 2018 – Physical Activity Guidelines for Americans (JAMA)', url: 'https://doi.org/10.1001/jama.2018.14854' },
  { label: 'Lear 2017 – Physical activity & mortality in 130,000 people (Lancet PURE)', url: 'https://doi.org/10.1016/S0140-6736(17)31634-3' },
  { label: 'Kodama 2009 – Cardiorespiratory fitness & mortality (JAMA)', url: 'https://doi.org/10.1001/jama.2009.681' },
];

/** KDIGO 2024 Rec 3.3.1.1: 0.8 g/kg body weight a day in CKD stages 3 to 5 (US-07 AC26). */
const REF_KDIGO_2024_CKD: SuggestionReference = { label: 'KDIGO 2024 – Clinical practice guideline for the evaluation and management of CKD', url: 'https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf' };
/** USPSTF 2022 on multivitamins (US-07 AC27). The label names no disease: it also shows on the US product card (US-61). */
const REF_USPSTF_2022_VITAMINS: SuggestionReference = { label: 'USPSTF 2022 – Vitamin, mineral and multivitamin supplementation: recommendation statement', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/recommendation/vitamin-supplementation-to-prevent-cvd-and-cancer-preventive-medication' };

export const REFS_BP_TRIALS: SuggestionReference[] = [
  { label: 'SPRINT 2015 – Intensive BP lowering <120 mmHg (NEJM)', url: 'https://doi.org/10.1056/NEJMoa1511939' },
  { label: 'Liu 2024 – ESPRIT: intensive BP lowering incl. diabetes (Lancet)', url: 'https://doi.org/10.1016/S0140-6736(24)01028-6' },
];

export const GUIDELINES_BP = ['ISH/ESH 2023'];

const MELATONIN_GUIDE_LINKS: SuggestionReference[] = [
  { label: 'Fourtillan et al., 2001', url: 'https://doi.org/10.1152/ajpendo.2001.280.1.E11' },
  { label: 'DeMuro et al., 2000', url: 'https://doi.org/10.1177/00912700022009422' },
  { label: 'Zhdanova et al., 2001', url: 'https://doi.org/10.1210/jcem.86.10.7901' },
  { label: 'Low et al., J Psychiatr Res 2020', url: 'https://doi.org/10.1016/j.jpsychires.2019.10.022' },
];

const COSMOS_GUIDE_LINKS: SuggestionReference[] = [
  { label: 'COSMOS, NCT02422745', url: 'https://clinicaltrials.gov/study/NCT02422745' },
  { label: 'Vyas et al., Am J Clin Nutr 2024', url: 'https://doi.org/10.1016/j.ajcnut.2023.12.011' },
];
const REFS_COSMOS: SuggestionReference[] = [
  ...COSMOS_GUIDE_LINKS,
  { label: 'Baker 2023 – Multivitamin & cognitive function: COSMOS-Mind trial (Alzheimers Dement)', url: 'https://doi.org/10.1002/alz.12767' },
];
const REF_WHO_DEMENTIA_2026: SuggestionReference = { label: 'WHO 2026 – Risk reduction of cognitive decline and dementia: guidelines, 2nd edition', url: 'https://www.who.int/publications/i/item/9789240123557' };
const REF_K2_VKA: SuggestionReference = { label: 'Theuwissen 2013 – Low-dose vitamin K2 (MK-7) and oral anticoagulant stability (J Thromb Haemost)', url: 'https://doi.org/10.1111/jth.12203' };
const REF_CREATINE_STRENGTH: SuggestionReference = { label: 'Kreider 2017 – ISSN position stand: creatine safety & efficacy (J Int Soc Sports Nutr)', url: 'https://doi.org/10.1186/s12970-017-0173-z' };
const REF_MPOD: SuggestionReference = { label: 'Wilson 2021 – Lutein/zeaxanthin intake & macular pigment optical density: meta-analysis (Adv Nutr)', url: 'https://doi.org/10.1093/advances/nmab071' };
const REFS_TMG_STRENGTH: SuggestionReference[] = [
  { label: 'Lee 2010 – Betaine supplementation and strength and power performance (J Int Soc Sports Nutr)', url: 'https://doi.org/10.1186/1550-2783-7-27' },
  { label: 'Pryor 2012 – Betaine supplementation and cycling sprint performance (J Int Soc Sports Nutr)', url: 'https://doi.org/10.1186/1550-2783-9-12' },
  { label: 'Nobari 2021 – Chronic betaine supplementation in young soccer players: RCT (J Int Soc Sports Nutr)', url: 'https://doi.org/10.1186/s12970-021-00464-y' },
];
const REF_OMEGA3_AF: SuggestionReference = { label: 'Gencer 2021 – Omega-3 dose & atrial fibrillation: meta-analysis of RCTs (Circulation)', url: 'https://doi.org/10.1161/CIRCULATIONAHA.121.055654' };

/**
 * The references of the US variants (US-61 AC3), keyed by card id like
 * suggestions-supplements.ts's US_SUPPLEMENT_DESCRIPTIONS. Read only by the US product
 * overlay (us-products.ts); never attached by the engine.
 */
export const US_SUPPLEMENT_REFERENCES: Readonly<Partial<Record<UsVariantCardId, SuggestionReference[]>>> = {
  // No cognition or memory references.
  'supplement-creatine': [REF_CREATINE_STRENGTH],
  // No macular degeneration trials.
  'supplement-lutein-zeaxanthin': [REF_MPOD],
  // US-80 AC9: only what supports the sentences kept. The trial registration, the warfarin study and USPSTF; no Vyas 2024.
  'supplement-micronutrient-base': [COSMOS_GUIDE_LINKS[0], REF_K2_VKA, REF_USPSTF_2022_VITAMINS],
  // The strength trials; no homocysteine meta-analysis.
  'supplement-tmg': REFS_TMG_STRENGTH,
  // Nie 2025 and Cheng 2017 support only the dropped sentences, so these two cite nothing.
  'supplement-taurine': [],
  'supplement-lycopene': [],
  // The warfarin study only: Kuang 2020 supports only the dropped bone mineral density sentence.
  'supplement-vitamin-d3-k2': [REF_K2_VKA],
  // The dose and atrial fibrillation meta-analysis only.
  'supplement-omega3': [REF_OMEGA3_AF],
};

export const SCOPE_AND_LIFESTYLE_EVIDENCE: Record<string, SuggestionEvidence> = {
  // ── Who the plan is for ────────────────────────────────────

  // No guideline tag or reference: this card states the plan's own scope, not
  // a finding. The guidelines behind the other cards are written for adults.
  'adults-only': {
    reason: 'The thresholds, targets and medicines in this plan come from research and guidelines written for adults. Children and teenagers are still growing, and their doctors judge weight, blood pressure and blood tests against ranges for their age, so adult targets could mislead.',
    guidelines: [],
    references: [],
  },

  // Same scope rule, for an unknown age: it stands in for the medicine cards.
  'add-birth-year': {
    reason: 'The medicines this plan can suggest discussing with your doctor come from guidelines written for adults aged 18 and over. Without your birth year the plan cannot tell whether they apply to you, so it leaves them out until you add it.',
    guidelines: [],
    references: [],
  },

  // ── Nutrition ──────────────────────────────────────────────

  'protein-target': {
    reason: 'Higher protein intake supports muscle maintenance, metabolic health, and healthy aging. Research shows that 1.2g per kg of ideal body weight optimises muscle protein synthesis. If kidney function is reduced (eGFR below 45), Dr Brad lowers the target to 1.0 g/kg of ideal body weight; KDIGO 2024 suggests 0.8 g/kg of body weight for adults with chronic kidney disease, stages 3 to 5, who are not on dialysis.',
    guidelines: ['ISSN 2017', 'KDIGO 2024'],
    references: [...REFS_PROTEIN, REF_KDIGO_2024_CKD],
  },

  'low-salt': {
    reason: 'Excess sodium raises blood pressure by increasing fluid retention. The ACC/AHA guidelines recommend an ideal sodium intake of less than 1,500mg per day for most adults. Meta-analyses confirm that reducing sodium intake produces meaningful blood pressure reductions, with greater benefit in those who already have elevated blood pressure.\n\nA potassium-enriched salt substitute (75% sodium chloride, 25% potassium chloride) lowered stroke, major cardiovascular events and death in the SSaSS trial, in people in rural China with a past stroke or older adults with high blood pressure. The 2025 AHA/ACC guideline says these substitutes can be useful, except in kidney disease or with medicines that reduce potassium excretion. NICE advises against them for people with diabetes and pregnant women too. So the plan says not to use one if you are pregnant, have kidney disease or diabetes, have been told to limit potassium, or take a potassium-sparing diuretic, a potassium supplement, an ACE inhibitor or an ARB, unless your doctor agrees, and shows the suggestion only with a current eGFR of 45 or more. NICE also advises against them for older people.',
    guidelines: [...GUIDELINES_BP, 'ACC/AHA 2017'],
    references: [
      ...REFS_SODIUM,
      ...REFS_BP_LIFESTYLE,
      REF_BP_2017,
      { label: 'Neal 2021 – Salt substitution and cardiovascular events: SSaSS trial (NEJM)', url: 'https://doi.org/10.1056/NEJMoa2105675' },
      { label: 'Gulati 2025 – 2025 AHA/ACC High Blood Pressure Guideline-at-a-Glance (JACC)', url: 'https://doi.org/10.1016/j.jacc.2025.07.010' },
      { label: 'NICE NG136 – Hypertension in adults: diagnosis and management', url: 'https://www.nice.org.uk/guidance/ng136/chapter/Recommendations' },
    ],
  },

  'fiber': {
    reason: 'Dietary fibre may lower cardiovascular risk through several mechanisms: reducing cholesterol absorption, improving blood sugar control, and supporting a healthy gut microbiome. Large cohort studies link the highest fibre intakes with roughly 15–30% lower rates of heart disease, stroke and death than the lowest, and trials show fibre lowers cholesterol and blood pressure.',
    guidelines: [],
    references: [
      { label: 'Reynolds 2019 – Carbohydrate quality & human health (Lancet meta-analyses)', url: 'https://doi.org/10.1016/S0140-6736(18)31809-9' },
      { label: 'Hartley 2016 – Fibre may lower cholesterol and diastolic blood pressure (Cochrane Review)', url: 'https://doi.org/10.1002/14651858.CD011472.pub2' },
    ],
  },

  'high-potassium': {
    reason: 'Potassium helps counteract the blood-pressure-raising effects of sodium. The ISH recommends 3,500–5,000mg/day from food sources. This recommendation only applies when kidney function is adequate (eGFR ≥45), as impaired kidneys may not excrete excess potassium safely.',
    guidelines: [...GUIDELINES_BP],
    references: REFS_BP_LIFESTYLE,
  },

  'lipid-diet': {
    reason: 'These foods lower LDL cholesterol through complementary mechanisms: beta-glucan (oats) and soluble fibre (psyllium, flaxseed) bind bile acids, reducing cholesterol reabsorption. Nuts (walnuts, almonds) provide unsaturated fats that improve the LDL-to-HDL ratio. Replacing saturated fat (butter) with monounsaturated fat (extra-virgin olive oil) directly lowers LDL. Soy protein (edamame) modestly reduces LDL when replacing animal protein. Combined, these dietary changes can reduce LDL cholesterol by 15–25%.',
    guidelines: ['ACC/AHA 2026 Dyslipidemia'],
    references: [
      { label: 'Jenkins 2011 – Portfolio Diet effect on LDL cholesterol (JAMA)', url: 'https://doi.org/10.1001/jama.2011.1202' },
      { label: 'Sabaté 2010 – Nut consumption and blood lipid levels (Arch Intern Med)', url: 'https://doi.org/10.1001/archinternmed.2010.79' },
      { label: 'Wei 2009 – Psyllium fibre lowers cholesterol: meta-analysis (Eur J Clin Nutr)', url: 'https://doi.org/10.1038/ejcn.2008.49' },
    ],
  },

  'trig-nutrition': {
    reason: 'Blood triglycerides are highly responsive to dietary changes — improvements can be seen within 2–3 weeks. The most effective dietary measures are reducing sugar and total calorie intake, and reducing alcohol for people who drink. Mendelian randomisation studies confirm that triglyceride-lowering reduces coronary heart disease risk.',
    guidelines: [],
    references: [
      { label: 'Ference 2019 – Triglyceride-lowering & coronary risk: Mendelian randomisation (JAMA)', url: 'https://doi.org/10.1001/jama.2018.20045' },
    ],
  },

  'reduce-alcohol': {
    reason: 'Alcohol contributes to weight gain (7 calories per gram), raises triglycerides, and elevates blood pressure. The International Society of Hypertension recommends reducing or eliminating alcohol intake for blood pressure management and metabolic health.',
    guidelines: [...GUIDELINES_BP],
    references: REFS_BP_LIFESTYLE,
  },

  // ── Exercise ───────────────────────────────────────────────

  'exercise': {
    reason: 'The World Health Organization (2020) and the Physical Activity Guidelines for Americans recommend at least 150 minutes of moderate-intensity aerobic activity, or at least 75 minutes of vigorous activity, or a mix of the two (each vigorous minute counts as about two moderate minutes), plus muscle-strengthening activity on 2 or more days a week. Large studies (PURE, 130,000 people across 17 countries) show that higher physical activity reduces all-cause mortality regardless of income level or country. Cardiorespiratory fitness is one of the strongest predictors of how long people live.',
    guidelines: ['WHO 2020', 'Physical Activity Guidelines 2018'],
    references: REFS_EXERCISE,
  },

  // ── Sleep ──────────────────────────────────────────────────

  'sleep': {
    reason: 'Consistent sleep of 7–9 hours per night is essential for cardiovascular health, immune function, and cognitive performance. A large meta-analysis of over 1.3 million participants found that both short sleep (<6 hours) and long sleep (>8–9 hours) are associated with significantly increased mortality risk.',
    guidelines: [],
    references: [
      { label: 'Cappuccio 2010 – Sleep duration & all-cause mortality: meta-analysis (Sleep)', url: 'https://doi.org/10.1093/sleep/33.5.585' },
    ],
  },
};

export const WAIST_EVIDENCE: Record<string, SuggestionEvidence> = {
  // ── General ────────────────────────────────────────────────

  'measure-waist': {
    reason: 'Fat around the middle is linked to heart and metabolic risk. Waist-to-height ratio can flag risk that a healthy BMI misses; the AACE 2025 and NICE guidelines suggest keeping it under 0.5.',
    guidelines: ['AACE 2025', 'NICE'],
    references: [
      { label: 'Ashwell 2012 – WHtR better than BMI for cardiometabolic risk (Obes Rev)', url: 'https://doi.org/10.1111/j.1467-789X.2011.00952.x' },
    ],
  },
};

export const BP_MEASURE_EVIDENCE: Record<string, SuggestionEvidence> = {
  // ── Blood Pressure ─────────────────────────────────────────

  'measure-bp': {
    reason: 'High blood pressure usually causes no symptoms, so a reading is the only way to know. Home readings with an automated upper-arm cuff, taken seated after a few minutes of rest, are a practical way to track it; every 2–4 weeks is enough to see a trend.\n\nThis plan aims for <120/80 mmHg, as some doctors do, based on the SPRINT and ESPRIT trials, or <130/80 mmHg if you\'re frail.',
    guidelines: ['ACC/AHA 2017', 'SPRINT 2015', 'ESPRIT 2024'],
    references: [REF_BP_2017, ...REFS_BP_TRIALS],
  },
};

export const SUPPLEMENT_AND_SKIN_EVIDENCE: Record<string, SuggestionEvidence> = {
  // ── Supplements ────────────────────────────────────────────

  'supplement-micronutrient-base': {
    reason: SUPPLEMENT_GUIDE.COSMOS + ' The effect on global cognition was equivalent to about 2 years less cognitive ageing.\n\nThe US Preventive Services Task Force (2022) found the evidence insufficient to weigh the benefits and harms of multivitamins for preventing heart disease or cancer in non-pregnant adults.\n\nThe base includes vitamin K2. In healthy volunteers taking a vitamin K antagonist, MK-7 (a form of vitamin K2) at 10 to 20 mcg a day lowered the INR enough to matter clinically in at least 40 to 60% of people, and 45 mcg a day lowered the group\'s average INR by about 40%. The study authors concluded that MK-7 supplements should be avoided with vitamin K antagonist therapy. If you take Warfarin (Coumadin, Marevan) or another vitamin K antagonist, check with your doctor or anticoagulation clinic before starting or stopping vitamin K2, because it can change your INR.',
    guidelines: [],
    cardReferences: [...COSMOS_GUIDE_LINKS, REF_K2_VKA, REF_USPSTF_2022_VITAMINS],
    references: [
      ...REFS_COSMOS,
      REF_K2_VKA,
      REF_USPSTF_2022_VITAMINS,
    ],
  },

  'supplement-vitamin-d3-k2': {
    reason: SUPPLEMENT_GUIDE.VITAMIN_D3_K2,
    guidelines: [],
    references: [
      { label: 'Kuang et al., Food Funct 2020', url: 'https://doi.org/10.1039/c9fo03063h' },
      REF_K2_VKA,
    ],
  },

  'supplement-creatine': {
    reason: 'Creatine monohydrate is one of the most well-studied supplements. A meta-analysis found it significantly increases muscle strength and lean mass when combined with resistance training. There is also an interesting signal that creatine may help memory, another possible benefit. Formal reviews are mixed. A systematic review (Avgerinos 2018) and two meta-analyses of small trials (Prokopidis 2023, Xu 2024) reported better memory, but the meta-analyses counted several tests from the same people as separate results. Reanalysed by its authors, Prokopidis 2023 found no clear overall memory benefit except in older adults (aged 66 to 76). Xu 2024 found no effect on overall cognition or executive function. In 2024 the European Food Safety Authority concluded that a cause-and-effect link between creatine and better cognitive function has not been established.',
    guidelines: [],
    references: [
      REF_CREATINE_STRENGTH,
      { label: 'Avgerinos 2018 – Creatine & cognition: systematic review (Exp Gerontol)', url: 'https://doi.org/10.1016/j.exger.2018.04.013' },
      { label: 'Prokopidis 2023 – Creatine & memory: meta-analysis of RCTs (Nutr Rev)', url: 'https://doi.org/10.1093/nutrit/nuac064' },
      { label: 'Prokopidis 2023 – Authors\' reply and reanalysis: memory benefit only in older adults (Nutr Rev)', url: 'https://doi.org/10.1093/nutrit/nuac111' },
      { label: 'Xu 2024 – Creatine & cognition in adults: meta-analysis of 16 RCTs (Front Nutr)', url: 'https://doi.org/10.3389/fnut.2024.1424972' },
      { label: 'EFSA 2024 – Creatine & cognitive function: health claim not substantiated (EFSA J)', url: 'https://doi.org/10.2903/j.efsa.2024.9100' },
    ],
  },

  'supplement-collagen': {
    reason: 'Collagen peptides may improve skin hydration and elasticity.',
    guidelines: [],
    references: [
      { label: 'Batool 2026 – Oral collagen peptides & skin: meta-analysis (J Cosmet Dermatol)', url: 'https://doi.org/10.1111/jocd.71041' },
    ],
  },

  'supplement-hyaluronic-acid': {
    reason: SUPPLEMENT_GUIDE.HYALURONIC_ACID,
    guidelines: [],
    references: [
      { label: 'Michelotti et al., Eur J Dermatol 2021', url: 'https://doi.org/10.1684/ejd.2021.4176' },
      { label: 'Dolečková et al., Sci Rep 2025', url: 'https://doi.org/10.1038/s41598-025-32758-5' },
    ],
  },

  // US-61: AREDS framing (Brad): beta-carotene in AREDS slowed progression; in
  // AREDS2 lutein and zeaxanthin worked as well, without the lung cancer signal.
  'supplement-lutein-zeaxanthin': {
    reason: 'Lutein and zeaxanthin are the pigments of the macula, the part of the eye that sees fine detail. A meta-analysis of 46 studies in adults with healthy eyes found that lutein and zeaxanthin supplements raise macular pigment optical density, more at higher doses. In the AREDS trial, a formula of vitamins C and E, beta-carotene and zinc slowed progression in people with intermediate macular degeneration, or advanced disease in one eye. In AREDS2, 10 mg of lutein and 2 mg of zeaxanthin worked as well as beta-carotene in that formula. Beta-carotene brought more lung cancers, mostly in former smokers; lutein and zeaxanthin did not.',
    guidelines: [],
    references: [
      REF_MPOD,
      { label: 'AREDS 2001 – Vitamins C and E, beta-carotene and zinc for age-related macular degeneration: AREDS Report 8 (Arch Ophthalmol)', url: 'https://doi.org/10.1001/archopht.119.10.1417' },
      { label: 'AREDS2 2013 – Lutein + zeaxanthin and omega-3 fatty acids for age-related macular degeneration (JAMA)', url: 'https://doi.org/10.1001/jama.2013.4997' },
      // The 10-year follow-up is what shows lutein and zeaxanthin carry no lung cancer signal.
      { label: 'AREDS2 Report 28, 2022 – Long-term outcomes of lutein/zeaxanthin vs beta-carotene, including lung cancer (JAMA Ophthalmol)', url: 'https://doi.org/10.1001/jamaophthalmol.2022.1640' },
    ],
  },

  'supplement-lycopene': {
    reason: SUPPLEMENT_GUIDE.LYCOPENE,
    guidelines: [],
    references: [
      { label: 'Cheng et al., Atherosclerosis 2017', url: 'https://doi.org/10.1016/j.atherosclerosis.2017.01.009' },
    ],
  },

  // US-61: the muscle evidence is small trials with mixed results, far weaker
  // than creatine's. Homocysteine and dementia stay off the card.
  'supplement-tmg': {
    reason: 'TMG (trimethylglycine, also called betaine) lowers blood homocysteine: a meta-analysis of randomized trials in healthy adults found that at least 4 g a day for 6 to 24 weeks lowered it. Small trials suggest it may improve strength and power, though results are mixed and the evidence is much weaker than for creatine.',
    guidelines: [],
    references: [
      { label: 'McRae 2013 – Betaine supplementation decreases plasma homocysteine: meta-analysis (J Chiropr Med)', url: 'https://doi.org/10.1016/j.jcm.2012.11.001' },
      ...REFS_TMG_STRENGTH,
    ],
  },

  'supplement-taurine': {
    reason: SUPPLEMENT_GUIDE.TAURINE,
    guidelines: [],
    references: [
      { label: 'Nie et al., Nutr Rev 2025', url: 'https://doi.org/10.1093/nutrit/nuaf220' },
    ],
  },

  'supplement-omega3': {
    reason: 'An updated meta-analysis of interventional trials found that omega-3 supplementation reduces cardiovascular events and cardiac death, with benefits increasing at higher doses. The effect appears strongest for EPA-rich formulations.\n\nHigher doses carry a cost. A meta-analysis of seven large cardiovascular trials found that omega-3 supplements raised the risk of atrial fibrillation, an irregular heart rhythm. The risk was greater in trials testing more than 1 g a day (hazard ratio 1.49) than in trials testing 1 g a day or less (1.12). Dr Brad thinks it is reasonable for adults to consider up to 1 g a day of EPA and DHA combined: benefit may rise with dose, but so may the risk of atrial fibrillation. If you have atrial fibrillation or take a blood thinner, check with your doctor first.\n\nOmega-3 levels may also matter for brain health. In one trial (VITACOG), B vitamin supplementation slowed brain atrophy by 40%, but only in participants with good omega-3 levels. When omega-3 was low, B vitamins had no effect. This suggests the cognitive benefit of B vitamins may depend on good omega-3 levels. A Dutch trial found the reverse. In FACIT (791 adults aged 50 to 70 with raised homocysteine), 800 mcg of folic acid a day improved global cognition and processing speed only in people with lower omega-3 levels. Omega-3 was not randomised in either trial, so how the two interact remains uncertain.\n\nThe WHO 2026 guideline on reducing the risk of cognitive decline and dementia recommends against omega-3, vitamin B, vitamin E and multivitamin-mineral supplements for that purpose in people without a diagnosed deficiency. It is a strong recommendation based on moderate-certainty evidence; WHO gave the reason as \'unexpected harmful effects that outweigh any potential benefits\'. It kept its 2019 recommendation without reassessing supplements, and it did not consider the omega-3 analyses of VITACOG or FACIT. It does not address omega-3 for heart health.',
    guidelines: [],
    references: [
      { label: 'Bernasconi 2021 – Omega-3 dose & cardiovascular outcomes (Mayo Clin Proc)', url: 'https://doi.org/10.1016/j.mayocp.2020.08.034' },
      REF_OMEGA3_AF,
      { label: 'Jernerén 2015 – B vitamins + omega-3 slow brain atrophy (Am J Clin Nutr)', url: 'https://doi.org/10.3945/ajcn.114.103283' },
      { label: 'Oulhaj 2016 – Omega-3 enhances B vitamin cognitive protection (J Alzheimers Dis)', url: 'https://doi.org/10.3233/JAD-150777' },
      { label: 'van Soest 2021 – Folic acid & cognition by omega-3 status: FACIT trial (Am J Clin Nutr)', url: 'https://doi.org/10.1093/ajcn/nqaa373' },
      REF_WHO_DEMENTIA_2026,
    ],
  },

  'supplement-sleep': {
    reason: SUPPLEMENT_GUIDE.MELATONIN + ' A 2024 dose-response meta-analysis of 26 trials suggests that taking it about 3 hours before bedtime may work better than taking it 30 minutes before.',
    guidelines: [],
    references: [
      ...MELATONIN_GUIDE_LINKS,
      { label: 'Cruz-Sanabria 2024 – Melatonin timing and dose: dose-response meta-analysis (J Pineal Res)', url: 'https://doi.org/10.1111/jpi.12985' },
    ],
    cardReferences: MELATONIN_GUIDE_LINKS,
  },

  'supplement-glycine': {
    reason: SUPPLEMENT_GUIDE.GLYCINE,
    guidelines: [],
    references: [
      { label: 'Inagawa et al., 2006', url: 'https://doi.org/10.1111/j.1479-8425.2006.00193.x' },
      { label: 'Yamadera et al., 2007', url: 'https://doi.org/10.1111/j.1479-8425.2007.00262.x' },
      { label: 'Bannai et al., 2012', url: 'https://doi.org/10.3389/fneur.2012.00061' },
    ],
  },

  'supplement-magnesium': {
    reason: SUPPLEMENT_GUIDE.MAGNESIUM,
    guidelines: [],
    references: [
      { label: 'Mah & Pitre, BMC Complement Med Ther 2021', url: 'https://doi.org/10.1186/s12906-021-03297-z' },
      { label: 'Schuster et al., Nat Sci Sleep 2025', url: 'https://doi.org/10.2147/NSS.S524348' },
      { label: 'Uwitonze & Razzaque, J Am Osteopath Assoc 2018', url: 'https://pubmed.ncbi.nlm.nih.gov/29480918/' },
    ],
  },

  // ── Skin Health ────────────────────────────────────────────

  'skin-moisturizer': {
    reason: 'Ceramides are the primary lipids in the skin barrier — a randomised trial showed ceramide-containing moisturisers significantly improved skin hydration and barrier function for up to 7 days. Niacinamide (vitamin B3) is a well-studied ingredient that reduces pigmentation, improves skin texture, and enhances the skin barrier.',
    guidelines: [],
    references: [
      { label: 'Lueangarun 2019 – Ceramide moisturiser efficacy (Dermatol Ther)', url: 'https://doi.org/10.1111/dth.13090' },
      { label: 'Hakozaki 2002 – Niacinamide reduces pigmentation (Br J Dermatol)', url: 'https://doi.org/10.1046/j.1365-2133.2002.04834.x' },
    ],
  },

  'skin-sunscreen': {
    reason: 'A landmark randomised trial (Hughes 2013) proved that daily sunscreen use prevents skin aging — not just sunburn, but the wrinkles, texture changes, and pigmentation caused by UV exposure. Daily broad-spectrum SPF 50+ sunscreen applied to exposed skin is one of the most evidence-backed anti-aging interventions available.',
    guidelines: [],
    references: [
      { label: 'Hughes 2013 – Sunscreen prevents skin aging: randomised trial (Ann Intern Med)', url: 'https://doi.org/10.7326/0003-4819-158-11-201306040-00002' },
      { label: 'Randhawa 2016 – Daily sunscreen improves photoaging (Dermatol Surg)', url: 'https://doi.org/10.1097/DSS.0000000000000879' },
    ],
  },

  'skin-retinoid': {
    reason: 'Retinoids (vitamin A derivatives) are a well-studied topical treatment for skin ageing. They stimulate collagen production, accelerate cell turnover, and improve skin texture. A randomised trial found Adapalene 0.3% comparable in efficacy to Tretinoin 0.05% for treating photoaging, with a similar safety profile. Caution: retinoids must not be used during pregnancy.',
    guidelines: [],
    references: [
      { label: 'Bagatin 2018 – Adapalene vs tretinoin for photoaging (Eur J Dermatol)', url: 'https://doi.org/10.1684/ejd.2018.3320' },
      { label: 'Zasada 2019 – Retinoids in skin treatments (Postepy Dermatol Alergol)', url: 'https://doi.org/10.5114/ada.2019.87443' },
    ],
  },

  'skin-advanced': {
    reason: 'For those seeking additional skin rejuvenation, several evidence-based professional treatments exist. Red light therapy (630–850nm) was shown in a controlled trial to significantly reduce wrinkles and increase collagen density. Resistance training has also been shown to improve dermal structure. Other professional options include fractional laser, IPL, and microneedling.',
    guidelines: [],
    references: [
      { label: 'Wunsch 2014 – Red light therapy for skin rejuvenation (Photomed Laser Surg)', url: 'https://doi.org/10.1089/pho.2013.3616' },
      { label: 'Nishikori 2023 – Resistance training rejuvenates skin (Sci Rep)', url: 'https://doi.org/10.1038/s41598-023-37207-9' },
    ],
  },
};
