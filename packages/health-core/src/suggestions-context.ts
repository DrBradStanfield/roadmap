import type { HealthResults, MedicationInputs, ScreeningInputs, Suggestion, SuggestionInputs } from './types';
import type { SuggestionEvidence } from './evidence';
import { formatValue, limitOf, limitSIText, type Comparator, type LimitField } from './lab-limits';
import type { UnitSystem, MetricType } from './units';
import { formatGradedReading, getDisplayLabel } from './units-display';
import type { LipidMarker } from './suggestions-lipids';
import type { WeightMedicationTrigger } from './suggestions-metabolic';

type DeepReadonly<T> = T extends (...args: never[]) => unknown ? T : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

export interface SuggestionContext {
  readonly inputs: DeepReadonly<SuggestionInputs>;
  readonly results: DeepReadonly<HealthResults>;
  readonly unitSystem: UnitSystem;
  readonly medications?: DeepReadonly<MedicationInputs>;
  readonly screenings?: DeepReadonly<ScreeningInputs>;
  /** Screening due dates are measured against this time. */
  readonly now: Date;
  readonly us: (metric: MetricType) => UnitSystem;
  /** A result printed as a limit shows its bound. */
  readonly shown: (field: LimitField, metric: MetricType, value: number) => string;
  /** A test saved as a limit without a graded value is held, not missing. */
  readonly limitLine: (label: string, field: LimitField, metric: MetricType) => string[];
  /** An input in SI with no unit, or its limit's text. */
  readonly bare: (field: LimitField, value: number) => string;
  /** eGFR of 45 or more with no newer creatinine. */
  readonly potassiumSafe: boolean;
  readonly newerLdl?: boolean;
  /** The plan's one lipid marker (ApoB > non-HDL > LDL-c), or null with no lipid on record. */
  readonly lipidMarker: DeepReadonly<LipidMarker> | null;
  /** Weight and diabetes medicine trigger. Builders must leave its reasons unchanged. */
  readonly weightMeds: WeightMedicationTrigger;
}

export function joinWithAnd(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function fmtMetric(metricType: MetricType, value: number, us: UnitSystem, comparator?: Comparator): string {
  return `${formatValue(metricType, value, us, comparator)} ${getDisplayLabel(metricType, us)}`;
}

export const bareReading = (inputs: Parameters<typeof limitOf>[0]): SuggestionContext['bare'] => (field, value) => {
  const limit = limitOf(inputs, field);
  return limit ? limitSIText(field, limit) : field === 'lpa' ? formatGradedReading('lpa', value, 'si') : String(Math.round(value));
};

/** At BMI 25–29.9, a waist-to-height ratio under 0.5 counts as Normal. Missing waist data counts as Overweight. */
export function isBmiElevated(category: string | undefined): boolean {
  return category !== undefined && category !== 'Normal' && category !== 'Underweight';
}

/** Medicine advice requires a known age of 18 or over. */
export function medicinesShown(results: Pick<HealthResults, 'age' | 'knownMinor'>): boolean {
  return results.age !== undefined && !results.knownMinor;
}

/** For a known minor, show only this card in place of the plan. */
export const adultsOnlyCard = (): Suggestion => ({
  id: 'adults-only',
  category: 'general',
  priority: 'info',
  title: 'This plan is built for adults',
  description: 'The suggestions here, including medicines to discuss with a doctor, are designed for people aged 18 and over. For anyone younger, talk with their doctor.',
});

export function attachEvidence(suggestions: Suggestion[], evidence: Readonly<Record<string, SuggestionEvidence>>): Suggestion[] {
  for (const s of suggestions) {
    const found = evidence[s.id]
      || evidence[s.id.replace(/-(?:overdue|upcoming|followup|date)$/, '').replace(/-repeat$/, '-elevated')];
    if (found) {
      // Supplement descriptions already include the trial summary. Show only citations in the expansion.
      if (s.category !== 'supplements') {
        s.reason = found.reason;
        s.guidelines = found.guidelines;
      }
      s.references = found.cardReferences ?? found.references;
    }
  }

  return suggestions;
}
