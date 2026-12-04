import type { HealthResults, SuggestionInputs, Suggestion, MedicationInputs, ScreeningInputs } from './types';
import { SUGGESTION_EVIDENCE } from './evidence';
import { fmtMetric, medicinesShown, type SuggestionContext } from './suggestions-context';
import { buildLifestyleSuggestions } from './suggestions-lifestyle';
import { buildMetabolicSuggestions, weightMedicationTrigger } from './suggestions-metabolic';
import { buildLipidSuggestions, lipidMarkerFor } from './suggestions-lipids';
import { buildScreeningSuggestions } from './suggestions-screening';
import { buildSupplementSuggestions } from './suggestions-supplements';
import { LIMIT_NOT_GRADED, limitOf, limitSIText, type LimitField } from './lab-limits';
import { type UnitSystem, type MetricType, EGFR_THRESHOLDS } from './units';
import { formatGradedReading, getDisplayLabel } from './units-display';

// Names other code imports from here; they live in the split's builder files (untangle lead A2-2).
export { joinWithAnd, medicinesShown } from './suggestions-context';
export { REDUCE_ALCOHOL_ID } from './suggestions-lifestyle';
export { weightMedIntro, weightMedicationTrigger, type WeightMedicationTrigger } from './suggestions-metabolic';
export { LIPID_MEDS_IN_STEPS, lipidMarkerFor, lipidTargetSentence, type LipidMarker } from './suggestions-lipids';
export { US_SUPPLEMENT_DESCRIPTIONS } from './suggestions-supplements';

/**
 * Generate personalized health suggestions based on inputs and calculated results.
 *
 * All input values and thresholds are in SI canonical units.
 * The `unitSystem` parameter controls how values are formatted in suggestion text.
 * `now` is the moment screening due dates are measured against (US-31 AC11).
 */
export function generateSuggestions(
  inputs: SuggestionInputs,
  results: HealthResults,
  unitSystem: UnitSystem = 'si',
  medications?: MedicationInputs,
  screenings?: ScreeningInputs,
  unitOverrides?: Partial<Record<MetricType, UnitSystem>>,
  now = new Date(),
): Suggestion[] {
  // Who the plan is for (US-07 AC6): its suggestions, medicines among them,
  // are built for adults. A known age under 18 gets this one card instead.
  if (results.knownMinor) {
    return withEvidence([{
      id: 'adults-only',
      category: 'general',
      priority: 'info',
      title: 'This plan is built for adults',
      description: 'The suggestions here, including medicines to discuss with a doctor, are designed for people aged 18 and over. For anyone younger, talk with their doctor.',
    }]);
  }

  /** Resolve effective unit system for a given metric (per-field override or global default) */
  const us = (metric: MetricType): UnitSystem => unitOverrides?.[metric] ?? unitSystem;
  // An input read from a result printed as a limit shows its bound, never the
  // value the plan graded it with (US-12 AC20).
  const shown = (field: LimitField, metric: MetricType, value: number): string => {
    const limit = limitOf(inputs, field);
    // HbA1c reads on the side of its grade lines (US-07 AC15); any other metric prints as formatValue does.
    return limit ? fmtMetric(metric, limit.bound, us(metric), limit.comparator)
      : `${formatGradedReading(metric, value, us(metric))} ${getDisplayLabel(metric, us(metric))}`;
  };
  /** A checklist line for a test saved as a limit with no graded value: held, not missing (US-12 AC20). */
  const limitLine = (label: string, field: LimitField, metric: MetricType): string[] => {
    const limit = limitOf(inputs, field);
    return limit ? [`\u2753 ${label}: ${shown(field, metric, limit.bound)} \u2014 ${LIMIT_NOT_GRADED}`] : [];
  };
  const bare = (field: LimitField, value: number): string => {
    const limit = limitOf(inputs, field);
    // Lp(a) reads on the side of its grade lines (US-07 AC15).
    return limit ? limitSIText(field, limit) : field === 'lpa' ? formatGradedReading('lpa', value, 'si') : String(Math.round(value));
  };

  // Potassium advice needs a current eGFR of 45 or more: the high-potassium card and the
  // salt substitute line both read this (US-07 AC8, AC13). Damaged kidneys may not clear
  // the extra potassium.
  const potassiumSafe = results.eGFR !== undefined && results.eGFR >= EGFR_THRESHOLDS.mildlyDecreased && !inputs.labEgfrOutdated;

  // The plan's one lipid marker (ApoB > non-HDL > LDL-c): lipid-diet, the medicine cascade and the
  // Lp(a) checklist all read whether it is at or above its target (US-07 AC5, AC28)
  const lipidMarker = lipidMarkerFor(inputs, results);

  // The weight and diabetes medicine trigger: the weight medicine cards and the blood pressure cards read it.
  const weightMeds = weightMedicationTrigger(inputs, results);

  // What every card builder reads, built once; the builders return their cards, joined here in the plan's order.
  const ctx: SuggestionContext = { inputs, results, unitSystem, medications, screenings, now, us, shown, limitLine, bare, potassiumSafe, lipidMarker, weightMeds };
  const metabolic = buildMetabolicSuggestions(ctx);
  const lipids = buildLipidSuggestions(ctx);
  const suggestions: Suggestion[] = [
    ...buildLifestyleSuggestions(ctx),
    ...metabolic.weightAndHba1c,
    ...lipids.labs,
    ...metabolic.bloodPressure,
    ...lipids.medicines,
    ...buildScreeningSuggestions(ctx),
    ...buildSupplementSuggestions(ctx),
  ];

  return withEvidence(applyUnknownAgeMedicineGate(suggestions, results));
}

/** Medicine cards need a known age of 18 or over (US-07 AC6). With no birth
 *  year they give way to one card, where the first of them stood. */
function applyUnknownAgeMedicineGate(suggestions: Suggestion[], results: HealthResults): Suggestion[] {
  const firstMedicine = medicinesShown(results) ? -1 : suggestions.findIndex((s) => s.category === 'medication');
  if (firstMedicine === -1) return suggestions;
  const kept = suggestions.filter((s) => s.category !== 'medication');
  kept.splice(firstMedicine, 0, {
    id: 'add-birth-year',
    category: 'general',
    priority: 'info',
    title: 'Add your birth year',
    description: 'Suggestions about medicines to discuss with your doctor need your age. Add your birth year to see them.',
  });
  return kept;
}

/** Attach clinical evidence (reason, guidelines, references) from evidence.ts. */
function withEvidence(suggestions: Suggestion[]): Suggestion[] {
  for (const s of suggestions) {
    // Direct match first, then prefix match for screening variants (-overdue, -upcoming, -followup); -repeat reads -elevated's (US-06 AC21)
    const evidence = SUGGESTION_EVIDENCE[s.id]
      || SUGGESTION_EVIDENCE[s.id.replace(/-(?:overdue|upcoming|followup)$/, '').replace(/-repeat$/, '-elevated')];
    if (evidence) {
      // Supplement cards already surface the trial summary in their visible
      // `description`, so the "Why this suggestion?" expansion shows only the
      // study citations (references) — no duplicated reason prose. Clinical
      // cards keep the full reason + guidelines + references.
      if (s.category !== 'supplements') {
        s.reason = evidence.reason;
        s.guidelines = evidence.guidelines;
      }
      s.references = evidence.references;
    }
  }

  return suggestions;
}
