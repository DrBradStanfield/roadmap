// The plan's lifestyle cards that no lab value triggers: the missing-measurement prompts (waist, then blood
// pressure), protein, fiber, exercise and sleep. Moved verbatim out of suggestions-lifestyle.ts, whose builder places them in the plan's
// order, so a caller can build them without the value-triggered cards and the calculators.
import type { Suggestion } from './types';
import { EGFR_G3A, getEgfrStatus } from './kidney';
import { proteinText } from './card-wording-general';
import { limitOf } from './lab-limits';
import { type UnitSystem, EGFR_THRESHOLDS } from './units';
import { fmtMetric, type SuggestionContext } from './suggestions-context';

// Metric-specific aliases for readability
const fmtWeight = (v: number, us: UnitSystem) => fmtMetric('weight', v, us);

/** The missing-measurement prompts, waist then blood pressure, that open the plan. */
export function measurementPrompts({ inputs, results }: Pick<SuggestionContext, 'inputs'> & { results: Pick<SuggestionContext['results'], 'waistToHeightRatio'> }): Suggestion[] {
  const suggestions: Suggestion[] = [];

  // === Missing measurements first (US-07 AC11, Brad 2026-11-02): waist, then blood pressure ===
  if (results.waistToHeightRatio === undefined) {
    suggestions.push({
      id: 'measure-waist',
      category: 'general',
      priority: 'attention',
      title: 'Measure your waist circumference',
      description: 'Fat around the middle raises heart and metabolic risk, even at a healthy weight. Aim for a waist under half your height. Add your waist measurement.',
    });
  }
  // The blood pressure cards below need both halves; without them, this prompt.
  if (inputs.systolicBp === undefined || inputs.diastolicBp === undefined) {
    suggestions.push({
      id: 'measure-bp',
      category: 'blood_pressure',
      priority: 'attention',
      ...(inputs.pressureOrder
        ? { title: 'Check your blood pressure reading', description: 'Your last reading looks swapped: the top number (systolic) should be higher than the bottom (diastolic). Check it and add it again.' }
        : { title: 'Measure your blood pressure', description: 'High blood pressure usually causes no symptoms, yet it raises the risk of stroke, heart attack and kidney disease. A simple automated upper-arm cuff at home is all you need. Sit quietly for a few minutes, then add your reading. Dr Brad aims for below 120/80 (130/80 if you\'re frail).' }),
    });
  }
  return suggestions;
}

/** The protein-target card, when the plan has an ideal body weight. */
export function proteinTargetCards({ inputs, results, us }: Pick<SuggestionContext, 'inputs' | 'results' | 'us'>): Suggestion[] {
  const suggestions: Suggestion[] = [];
  // Protein target (core recommendation, adjusted for CKD). Needs sex, as ideal body weight does (US-07 AC8).
  const isCkd = results.eGFR !== undefined && results.eGFR < EGFR_THRESHOLDS.mildlyDecreased;
  if (results.idealBodyWeight !== undefined && results.proteinTarget !== undefined) {
    suggestions.push({
      id: 'protein-target',
      category: 'nutrition',
      priority: 'info',
      title: `Daily protein target: ${results.proteinTarget}g`,
      description: proteinText(isCkd ? 'low' : results.eGFR !== undefined && !limitOf(inputs, 'labEgfr') && getEgfrStatus(results.eGFR) === EGFR_G3A ? 'reduced' : 'standard', results.proteinTarget, fmtWeight(results.idealBodyWeight, us('weight'))),
    });
  }
  return suggestions;
}

// Fiber — shown to everyone, lipid-diet or not (Brad 2026-11-05)
export const fiberCard = (): Suggestion => ({
  id: 'fiber',
  category: 'nutrition',
  priority: 'info',
  title: 'Maximize fiber intake',
  description: 'Aim for 25-35g of fiber daily from whole grains, fruits, and vegetables. Increase gradually to avoid discomfort. If you have IBS or IBD, discuss appropriate fiber levels with your doctor.',
});

// Exercise — always show
export const exerciseCard = (): Suggestion => ({
  id: 'exercise',
  category: 'exercise',
  priority: 'info',
  title: 'Regular cardio and resistance training',
  description: 'Aim for at least 150 minutes of moderate cardio, or 75 vigorous, or a mix (vigorous minutes count double), plus 2-3 resistance training sessions per week. This combination supports cardiovascular health, muscle mass, and metabolic function.',
});

// Sleep — always show
export const sleepCard = (): Suggestion => ({
  id: 'sleep',
  category: 'sleep',
  priority: 'info',
  title: 'Prioritize quality sleep',
  description: 'Aim for 7-9 hours of sleep per night. Maintain a consistent sleep schedule, limit screens before bed, and keep your bedroom cool and dark.',
});
