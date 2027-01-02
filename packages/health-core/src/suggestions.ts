import type { HealthResults, SuggestionInputs, Suggestion, MedicationInputs, ScreeningInputs } from './types';
import { STAGE1_POTASSIUM } from './evidence-flags';
import { statinRead } from './medication-options';
import { SUGGESTION_EVIDENCE } from './evidence';
import { adultsOnlyCard, attachEvidence, fmtMetric, medicinesShown, type SuggestionContext } from './suggestions-context';
import { buildLifestyleSuggestions } from './suggestions-lifestyle';
import { potassiumAdviceSafe } from './suggestions-lifestyle-always';
import { buildMetabolicSuggestions, weightMedicationTrigger } from './suggestions-metabolic';
import { buildLipidSuggestions, lipidMarkerFor } from './suggestions-lipids';
import { buildScreeningSuggestions } from './suggestions-screening';
import { buildSupplementSuggestions } from './suggestions-supplements';
import { LIMIT_NOT_GRADED, limitOf, limitSIText, type LimitField } from './lab-limits';
import { EGFR_THRESHOLDS, type UnitSystem, type MetricType } from './units';
import { formatGradedReading, getDisplayLabel } from './units-display';

export { joinWithAnd, medicinesShown } from './suggestions-context';
export { REDUCE_ALCOHOL_ID } from './suggestions-lifestyle';
export { weightMedicationTrigger, type WeightMedicationTrigger } from './suggestions-metabolic';
export { lipidMarkerFor, type LipidMarker } from './suggestions-lipids';
export { US_SUPPLEMENT_DESCRIPTIONS } from './suggestions-supplements';

// Input values and thresholds are in SI canonical units. `unitSystem` controls formatting.
// Screening due dates are measured against `now`.
export function generateSuggestions(
  inputs: SuggestionInputs,
  results: HealthResults,
  unitSystem: UnitSystem = 'si',
  savedMedications?: MedicationInputs,
  screenings?: ScreeningInputs,
  unitOverrides?: Partial<Record<MetricType, UnitSystem>>,
  now = new Date(),
  newerLdl = false,
): Suggestion[] {
  if (results.knownMinor) {
    return withEvidence([adultsOnlyCard()]);
  }

  const us = (metric: MetricType): UnitSystem => unitOverrides?.[metric] ?? unitSystem;
  // Show the bound of a limit, never the value the plan graded it with.
  const shown = (field: LimitField, metric: MetricType, value: number): string => {
    const limit = limitOf(inputs, field);
    return limit ? fmtMetric(metric, limit.bound, us(metric), limit.comparator)
      : `${formatGradedReading(metric, value, us(metric), inputs.sex)} ${getDisplayLabel(metric, us(metric))}`;
  };
  // A limit with no graded value is held, not missing.
  const limitLine = (label: string, field: LimitField, metric: MetricType): string[] => {
    const limit = limitOf(inputs, field);
    return limit ? [`\u2753 ${label}: ${shown(field, metric, limit.bound)} \u2014 ${LIMIT_NOT_GRADED}`] : [];
  };
  const bare = (field: LimitField, value: number): string => {
    const limit = limitOf(inputs, field);
    return limit ? limitSIText(field, limit) : field === 'lpa' ? formatGradedReading('lpa', value, 'si') : String(Math.round(value));
  };

  // Every medicine card reads the statin's name here, once.
  const statin = savedMedications?.statin;
  const medications = statin?.drug ? { ...savedMedications, statin: { ...statin, drug: statinRead(statin.drug) } } : savedMedications;

  const potassiumSafe = potassiumAdviceSafe(results.eGFR, inputs);

  const lipidMarker = lipidMarkerFor(inputs, results);

  const weightMeds = weightMedicationTrigger(inputs, results);

  const ctx: SuggestionContext = { newerLdl, inputs, results, unitSystem, medications, screenings, now, us, shown, limitLine, bare, potassiumSafe, lipidMarker, weightMeds };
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

  const cards = withEvidence(applyUnknownAgeMedicineGate(suggestions, results));
  // Unlike the food card, the stage 1 reason keeps the phrase for unknown or outdated eGFR.
  const lowEgfr = !inputs.labEgfrOutdated && results.eGFR !== undefined && results.eGFR < EGFR_THRESHOLDS.mildlyDecreased;
  if (inputs.highPotassium || lowEgfr) {
    const stage1 = cards.find(card => card.id === 'bp-stage1');
    if (stage1?.reason) stage1.reason = stage1.reason.replace(STAGE1_POTASSIUM, '');
  }
  return cards;
}

// Medicine cards need a known age of 18 or over.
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

function withEvidence(suggestions: Suggestion[]): Suggestion[] {
  return attachEvidence(suggestions, SUGGESTION_EVIDENCE);
}
