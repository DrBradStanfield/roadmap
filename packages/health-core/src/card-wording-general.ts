/**
 * Card words for the general cards (protein, supplements, skin), with the same
 * rules as card-wording.ts, which re-exports the original lines (US-07 AC23 to AC27).
 */

// ---------------------------------------------------------------- Protein (P1 to P3)

/** The protein card: `kidney` is 'reduced' for an exact eGFR of 45 to 59 (a limit cannot
 *  pick that band), 'low' below 45, where the target drops to 1.0 g per kg. */
export function proteinText(kidney: 'standard' | 'reduced' | 'low', grams: number, weight: string): string {
  if (kidney === 'standard') return `Dr Brad suggests ${grams}g of protein a day, based on your ideal body weight of ${weight}, to support muscle.`;
  const target = kidney === 'low' ? 'Dr Brad lowers his target to' : 'Dr Brad\'s plan suggests';
  return `If you have chronic kidney disease, kidney guidelines suggest less protein. ${target} ${grams}g a day here, based on your ideal weight of ${weight}. Ask your doctor what amount is safe for your kidneys.`;
}

/** The record plan's protein card (draft, 9 Dec 2026): the same bands and grams as proteinText, without "Dr Brad
 *  suggests" or "target". 'reduced' keeps the 1.2 g/kg grams; 'low' is the 1.0 g/kg step. */
export function recordProteinText(kidney: 'standard' | 'reduced' | 'low', grams: number, weight: string): string {
  if (kidney === 'standard') return `About 1.2 g of protein per kg of ideal body weight a day supports muscle. For an ideal body weight of ${weight}, that is about ${grams}g a day.`;
  if (kidney === 'reduced') return `About ${grams}g of protein a day (based on ${weight}). With lower kidney function, protein needs are often lower. Ask your doctor what amount is right for you.`;
  return `A lower amount for ${weight} is about ${grams}g of protein a day. With lower kidney function, guidelines often suggest less protein. Ask your doctor what amount is right for you.`;
}

// ---------------------------------------------------------------- Skin (K1)

export const RETINOID_TEXT = 'Consider discussing a topical retinoid, such as Adapalene or Tretinoin, with your doctor or pharmacist. Retinoids are well studied for skin texture and collagen, and are used at night with daily sunscreen. They must not be used during pregnancy. Tretinoin needs a prescription.';
/** The record plan's (US-77 AC8): RETINOID_TEXT without the prescription medicine and its sentence. */
export const RECORD_RETINOID_TEXT = 'Consider discussing a topical retinoid, such as Adapalene, with your doctor or pharmacist. Retinoids are well studied for skin texture and collagen, and are used at night with daily sunscreen. They must not be used during pregnancy.';

/** A text's first sentence: up to its first full stop followed by a space (US-80: the US variants, the list's lines). */
export function firstSentence(text: string): string {
  const end = text.indexOf('. ');
  return end < 0 ? text : text.slice(0, end + 1);
}

// The vitamin D3 and K2 entry in pieces, so its US text (suggestions-supplements.ts) is the entry minus a sentence.
export const D3_K2_ROLE = 'Vitamin D3 supports calcium absorption in the gut and plays a role in bone mineralization. Vitamin K2 activates osteocalcin, a protein that binds calcium in bone. MK-7 is the long-chain menaquinone form with the longest half-life of the K2 forms studied.';
const D3_K2_BONE_DENSITY = 'A meta-analysis of 8 randomized controlled trials found combined vitamin K and D supplementation was associated with improved bone mineral density and reduced undercarboxylated osteocalcin.';
export const D3_K2_CLOTTING = 'Vitamin K2 can affect blood clotting, so anyone taking a blood thinner such as warfarin should speak to their doctor first.';

// US-07 AC35. The guide entries also supply the evidence text.
export const SUPPLEMENT_GUIDE = {
  COSMOS: 'COSMOS randomized 21,442 US adults (women aged 65 and over, men aged 60 and over) to a daily multivitamin-mineral supplement or a placebo. A 2024 meta-analysis of three cognitive studies within COSMOS (5,203 people) found the daily multivitamin improved global cognition and episodic memory compared with placebo.',
  VITAMIN_D3_K2: `${D3_K2_ROLE} ${D3_K2_BONE_DENSITY} ${D3_K2_CLOTTING}`,
  LYCOPENE: 'Lycopene is the red carotenoid in tomatoes. A 2017 meta-analysis of tomato and lycopene trials found lycopene supplements lowered systolic blood pressure by about 5.7 mmHg on average.',
  HYALURONIC_ACID: 'Hyaluronic acid taken by mouth has been tested for skin in double-blind trials. In a trial of 60 women, those taking 200 mg a day for 28 days saw skin hydration rise by 10.6% and wrinkle depth fall by 18.8% from baseline. Both changes were greater than with placebo. In a 12-week trial in 150 adults, 120 mg a day improved skin hydration and elasticity.',
  TAURINE: 'Taurine is an amino acid found in high amounts in heart muscle, skeletal muscle and the brain. A 2025 meta-analysis of 34 randomized trials found taurine supplements lowered fasting blood glucose, total and LDL cholesterol, blood pressure and C-reactive protein, a marker of inflammation. The researchers found larger effects at doses of 1.5 to 3 g a day.',
  MELATONIN: 'The body makes roughly 20 to 40 micrograms of melatonin a night. In a study of 2 mg and 4 mg tablets, only about 15% of an oral dose reached the bloodstream. In adults over 50, 0.3 mg raised night-time melatonin to normal levels, while 3 mg kept it raised into the daylight hours and lowered body temperature. An umbrella review found melatonin shortened the time to fall asleep and lengthened total sleep. Rules on buying melatonin differ by country: it is prescription-only in the UK and a scheduled medicine in Australia.',
  GLYCINE: 'Three small trials gave 3 g of glycine before bed: people rated their sleep better, fell asleep faster and felt less tired the next day. In one, overnight recordings showed people reached slow-wave sleep sooner. No trial reported fewer night-time wake-ups.',
  MAGNESIUM: 'Magnesium is needed to convert vitamin D into its active hormone form, calcitriol. A 2021 review pooled two small trials that gave 500 to 729 mg a day of magnesium as magnesium oxide: people fell asleep about 17 minutes sooner than with placebo, and the evidence was rated low to very low quality. A 2025 trial in 155 adults with poor sleep gave 250 mg a day as magnesium bisglycinate: a sleep-difficulty questionnaire improved slightly more than with placebo, while a single sleep-quality rating did not differ.',
} as const;
