// The plan's missing-measurement and lifestyle cards (untangle lead A2-2), moved verbatim from
// generateSuggestions (suggestions.ts), where they open the plan: waist and blood pressure prompts, protein,
// sodium, fiber, potassium, the lipid diet, triglyceride diet, alcohol, exercise and sleep.
import type { Suggestion } from './types';
import { isBpAboveGoal } from './bp-tier';
import { TRIGLYCERIDES_THRESHOLDS } from './units';
import { isBmiElevated, type SuggestionContext } from './suggestions-context';
import { exerciseCard, fiberCard, measurementPrompts, proteinTargetCards, sleepCard } from './suggestions-lifestyle-always';

/** The card whose Dismiss asks "Do you drink alcohol?" (US-60). */
export const REDUCE_ALCOHOL_ID = 'reduce-alcohol';

/** Dietary advice for elevated lipids: the lipid-diet card's text. */
const LIPID_DIET_ADVICE = 'Specific foods can lower LDL cholesterol: oats, walnuts, almonds, ground flaxseed, edamame, and replacing butter with extra-virgin olive oil. If you don\'t have IBS or IBD, beans, lentils, chickpeas, and mixed vegetables are also great options. Psyllium husk is a soluble fibre that is well-tolerated even with IBS or IBD; discuss with your doctor whether it fits your routine.';

/** The missing-measurement prompts, then the lifestyle cards, in the plan's order. The always-shown ones are
 *  suggestions-lifestyle-always.ts's. */
export function buildLifestyleSuggestions(ctx: SuggestionContext): Suggestion[] {
  const { inputs, results, potassiumSafe, lipidMarker } = ctx;
  const suggestions: Suggestion[] = [];

  suggestions.push(...measurementPrompts(ctx));

  // === Always-show lifestyle suggestions ===

  suggestions.push(...proteinTargetCards(ctx));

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

  suggestions.push(fiberCard());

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

  suggestions.push(exerciseCard(), sleepCard());

  return suggestions;
}
