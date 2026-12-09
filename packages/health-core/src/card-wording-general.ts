/**
 * Card words for the general cards (protein, multivitamin, skin), with the same
 * rules as card-wording.ts, which re-exports them (US-07 AC23 to AC27).
 */

// ---------------------------------------------------------------- Protein (P1 to P3)

/** The protein card: `kidney` is 'reduced' for an exact eGFR of 45 to 59 (a limit cannot
 *  pick that band), 'low' below 45, where the target drops to 1.0 g per kg. */
export function proteinText(kidney: 'standard' | 'reduced' | 'low', grams: number, weight: string): string {
  if (kidney === 'standard') return `Dr Brad suggests ${grams}g of protein a day, based on your ideal body weight of ${weight}, to support muscle.`;
  const target = kidney === 'low' ? 'Dr Brad lowers his target to' : 'Dr Brad\'s plan suggests';
  return `If you have chronic kidney disease, kidney guidelines suggest less protein. ${target} ${grams}g a day here, based on your ideal weight of ${weight}. Ask your doctor what amount is safe for your kidneys.`;
}

// ---------------------------------------------------------------- Multivitamin (K4)

export const MULTIVITAMIN_VIEW = 'Guidelines do not recommend a daily multivitamin for everyone. Taking one is Dr Brad\'s view.';
/** The US product card names neither Dr Brad nor a disease (US-61). */
export const MULTIVITAMIN_VIEW_US = 'This suggestion is not from a guideline.';

// ---------------------------------------------------------------- Skin (K1)

export const RETINOID_TEXT = 'Consider discussing a topical retinoid, such as Adapalene or Tretinoin, with your doctor or pharmacist. Retinoids are well studied for skin texture and collagen, and are used at night with daily sunscreen. They must not be used during pregnancy. Tretinoin needs a prescription.';
