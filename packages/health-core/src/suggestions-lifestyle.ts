import type { Suggestion } from './types';
import { isBpAboveGoal } from './bp-tier';
import { HBA1C_THRESHOLDS, TRIGLYCERIDES_THRESHOLDS } from './units';
import { isBmiElevated, type SuggestionContext } from './suggestions-context';
import { HIGH_POTASSIUM_TEXT, LIPID_DIET_ADVICE, LOW_SALT_TEXT, REDUCE_ALCOHOL_ID, exerciseCard, fiberCard, measurementPrompts, proteinTargetCards, sleepCard } from './suggestions-lifestyle-always';

export { REDUCE_ALCOHOL_ID };


export function buildLifestyleSuggestions(ctx: SuggestionContext): Suggestion[] {
  const { inputs, results, potassiumSafe, lipidMarker } = ctx;
  const suggestions: Suggestion[] = [];

  suggestions.push(...measurementPrompts(ctx));

  suggestions.push(...proteinTargetCards(ctx));

  if (isBpAboveGoal(inputs.systolicBp, inputs.diastolicBp, results.age)) {
    const showSubstitute = potassiumSafe && (inputs.hba1c === undefined ? !inputs.limits?.hba1c : inputs.hba1c < HBA1C_THRESHOLDS.diabetes);
    suggestions.push({
      id: 'low-salt',
      category: 'nutrition',
      priority: 'info',
      title: 'Reduce sodium intake',
      description: LOW_SALT_TEXT
        + (showSubstitute ? ' A potassium-enriched salt substitute can also help cut sodium, but not if you are pregnant, have kidney disease or diabetes, have been told to limit potassium, or take a potassium-sparing diuretic, a potassium supplement, an ACE inhibitor or an ARB, unless your doctor agrees.' : ''),
    });
  }

  suggestions.push(fiberCard());

  if (potassiumSafe) {
    suggestions.push({
      id: 'high-potassium',
      category: 'nutrition',
      priority: 'info',
      title: 'Increase potassium-rich foods',
      description: HIGH_POTASSIUM_TEXT,
    });
  }

  if (lipidMarker?.elevated) {
    suggestions.push({
      id: 'lipid-diet',
      category: 'nutrition',
      priority: 'info',
      title: 'Foods that lower cholesterol',
      description: LIPID_DIET_ADVICE,
    });
  }

  if (inputs.triglycerides !== undefined && inputs.triglycerides >= TRIGLYCERIDES_THRESHOLDS.borderline) {
    suggestions.push({
      id: 'trig-nutrition',
      category: 'nutrition',
      priority: 'attention',
      title: 'Reduce triglycerides with diet',
      description: `Blood triglycerides are very diet-sensitive—improvements can be seen within 2-3 weeks. Key measures: ${inputs.alcohol === 'none' ? '' : 'limit alcohol, '}reduce sugar intake, and reduce total fat and calorie intake.`,
    });
  }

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
