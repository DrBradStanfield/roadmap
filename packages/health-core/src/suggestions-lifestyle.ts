// The plan's missing-measurement and lifestyle cards (untangle lead A2-2), moved verbatim from
// generateSuggestions (suggestions.ts), where they open the plan: waist and blood pressure prompts, protein,
// sodium, fiber, potassium, the lipid diet, triglyceride diet, alcohol, exercise and sleep.
import type { Suggestion } from './types';
import { isBpAboveGoal } from './bp-tier';
import { EGFR_G3A, getEgfrStatus } from './calculations';
import { proteinText } from './card-wording';
import { limitOf } from './lab-limits';
import { type UnitSystem, TRIGLYCERIDES_THRESHOLDS, EGFR_THRESHOLDS } from './units';
import { fmtMetric, isBmiElevated, type SuggestionContext } from './suggestions-context';

/** The card whose Dismiss asks "Do you drink alcohol?" (US-60). */
export const REDUCE_ALCOHOL_ID = 'reduce-alcohol';

/** Dietary advice for elevated lipids: the lipid-diet card's text. */
const LIPID_DIET_ADVICE = 'Specific foods can lower LDL cholesterol: oats, walnuts, almonds, ground flaxseed, edamame, and replacing butter with extra-virgin olive oil. If you don\'t have IBS or IBD, beans, lentils, chickpeas, and mixed vegetables are also great options. Psyllium husk is a soluble fibre that is well-tolerated even with IBS or IBD; discuss with your doctor whether it fits your routine.';

// Metric-specific aliases for readability
const fmtWeight = (v: number, us: UnitSystem) => fmtMetric('weight', v, us);

/** The missing-measurement prompts, then the lifestyle cards, in the plan's order. */
export function buildLifestyleSuggestions({ inputs, results, us, potassiumSafe, lipidMarker }: SuggestionContext): Suggestion[] {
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

  // === Always-show lifestyle suggestions ===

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

  // Low salt — above the age-dependent BP goal (US-07 AC28); the salt substitute line only when potassiumSafe.
  if (isBpAboveGoal(inputs.systolicBp, inputs.diastolicBp, results.age)) {
    suggestions.push({
      id: 'low-salt',
      category: 'nutrition',
      priority: 'info',
      title: 'Reduce sodium intake',
      description: 'Aim for less than 1,500mg of sodium daily. Most excess sodium comes from processed foods. Reducing sodium can help lower blood pressure.'
        + (potassiumSafe ? ' A potassium-enriched salt substitute can also help cut sodium, but not if you are pregnant, have kidney disease or diabetes, have been told to limit potassium, or take a potassium-sparing diuretic, a potassium supplement, an ACE inhibitor or an ARB, unless your doctor agrees.' : ''),
    });
  }

  // Fiber — shown to everyone, lipid-diet or not (Brad 2026-11-05)
  suggestions.push({
    id: 'fiber',
    category: 'nutrition',
    priority: 'info',
    title: 'Maximize fiber intake',
    description: 'Aim for 25-35g of fiber daily from whole grains, fruits, and vegetables. Increase gradually to avoid discomfort. If you have IBS or IBD, discuss appropriate fiber levels with your doctor.',
  });

  // High-potassium diet — only when eGFR ≥ 45 (safe kidney function), from an eGFR no newer
  // creatinine has outdated (US-07 AC8): potassium advice errs on the cautious side.
  if (potassiumSafe) {
    suggestions.push({
      id: 'high-potassium',
      category: 'nutrition',
      priority: 'info',
      title: 'Increase potassium-rich foods',
      description: 'Aim for 3,500–5,000mg of potassium daily from fruits, vegetables, and legumes. High potassium intake supports healthy blood pressure and cardiovascular function.',
    });
  }

  // Lipid-lowering diet — specific foods when the plan's lipid marker is at or above its target
  if (lipidMarker?.elevated) {
    suggestions.push({
      id: 'lipid-diet',
      category: 'nutrition',
      priority: 'info',
      title: 'Foods that lower cholesterol',
      description: LIPID_DIET_ADVICE,
    });
  }

  // Triglycerides nutrition advice — diet is first-line treatment for elevated trigs
  if (inputs.triglycerides !== undefined && inputs.triglycerides >= TRIGLYCERIDES_THRESHOLDS.borderline) {
    suggestions.push({
      id: 'trig-nutrition',
      category: 'nutrition',
      priority: 'attention',
      title: 'Reduce triglycerides with diet',
      // US-60: no "limit alcohol" for someone who has said they don't drink.
      description: `Blood triglycerides are very diet-sensitive—improvements can be seen within 2-3 weeks. Key measures: ${inputs.alcohol === 'none' ? '' : 'limit alcohol, '}reduce sugar intake, and reduce total fat and calorie intake.`,
    });
  }

  // Reduce alcohol — when weight is a concern (US-07 AC28) or triglycerides are elevated,
  // unless the person has said they don't drink (US-60)
  if (inputs.alcohol !== 'none' && (
    isBmiElevated(results.bmiCategory) ||
    (inputs.triglycerides !== undefined && inputs.triglycerides >= TRIGLYCERIDES_THRESHOLDS.borderline)
  )) {
    suggestions.push({
      id: REDUCE_ALCOHOL_ID,
      category: 'nutrition',
      priority: 'attention',
      title: 'Reduce alcohol intake',
      description: 'Reduce and ideally completely stop alcohol intake. Alcohol contributes to weight gain, elevated triglycerides, and increased blood pressure.',
    });
  }

  // Exercise — always show
  suggestions.push({
    id: 'exercise',
    category: 'exercise',
    priority: 'info',
    title: 'Regular cardio and resistance training',
    description: 'Aim for at least 150 minutes of moderate cardio, or 75 vigorous, or a mix (vigorous minutes count double), plus 2-3 resistance training sessions per week. This combination supports cardiovascular health, muscle mass, and metabolic function.',
  });

  // Sleep — always show
  suggestions.push({
    id: 'sleep',
    category: 'sleep',
    priority: 'info',
    title: 'Prioritize quality sleep',
    description: 'Aim for 7-9 hours of sleep per night. Maintain a consistent sleep schedule, limit screens before bed, and keep your bedroom cool and dark.',
  });

  return suggestions;
}
