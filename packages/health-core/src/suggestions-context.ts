// What every card builder reads (untangle lead A2-2): generateSuggestions
// (suggestions.ts) builds it once per plan, and each suggestions-<domain>.ts
// builder takes it and returns its own cards. Builders never write to it.
// The small helpers more than one builder reads live here too.
import type { HealthResults, MedicationInputs, ScreeningInputs, Suggestion, SuggestionInputs } from './types';
import type { SuggestionEvidence } from './evidence';
import { formatValue, type Comparator, type LimitField } from './lab-limits';
import type { UnitSystem, MetricType } from './units';
import { getDisplayLabel } from './units-display';
import type { LipidMarker } from './suggestions-lipids';
import type { WeightMedicationTrigger } from './suggestions-metabolic';

/** Read-only all the way down, so a builder that writes to a record it was given does not compile. */
type DeepReadonly<T> = T extends (...args: never[]) => unknown ? T : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

export interface SuggestionContext {
  readonly inputs: DeepReadonly<SuggestionInputs>;
  readonly results: DeepReadonly<HealthResults>;
  /** The plan's unit system (the sunscreen card picks its product by it). */
  readonly unitSystem: UnitSystem;
  readonly medications?: DeepReadonly<MedicationInputs>;
  readonly screenings?: DeepReadonly<ScreeningInputs>;
  /** The moment screening due dates are measured against (US-31 AC11). */
  readonly now: Date;
  /** Resolve effective unit system for a given metric (per-field override or global default) */
  readonly us: (metric: MetricType) => UnitSystem;
  /** An input as the plan prints it: a result printed as a limit shows its bound (US-12 AC20). */
  readonly shown: (field: LimitField, metric: MetricType, value: number) => string;
  /** A checklist line for a test saved as a limit with no graded value: held, not missing (US-12 AC20). */
  readonly limitLine: (label: string, field: LimitField, metric: MetricType) => string[];
  /** An input in SI with no unit, or its limit's text. */
  readonly bare: (field: LimitField, value: number) => string;
  /** A current eGFR of 45 or more: the potassium card, the salt substitute line and the blood pressure cards read it (US-07 AC8, AC13). */
  readonly potassiumSafe: boolean;
  /** The plan's one lipid marker (ApoB > non-HDL > LDL-c), or null with no lipid on record. */
  readonly lipidMarker: DeepReadonly<LipidMarker> | null;
  /** The weight and diabetes medicine trigger (US-06 AC6). Shallow read-only: card-wording.ts takes its reasons as string[]. */
  readonly weightMeds: WeightMedicationTrigger;
}

/** Join a list the way the plan writes it: "a, b and c". */
export function joinWithAnd(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Format a metric value with its display unit, e.g. "5.7%", "39 mmol/mol" or a limit's "< 39 mmol/mol" (US-12 AC20). */
export function fmtMetric(metricType: MetricType, value: number, us: UnitSystem, comparator?: Comparator): string {
  return `${formatValue(metricType, value, us, comparator)} ${getDisplayLabel(metricType, us)}`;
}

/** Weight is a concern: Overweight or Obese. getBMICategory counts BMI 25–29.9 with a waist-to-height
 *  ratio under 0.5 as Normal, and with no waist as Overweight. The weight-medicine trigger, the alcohol card
 *  and the Lp(a) checklist read it (US-07 AC28). */
export function isBmiElevated(category: string | undefined): boolean {
  return category !== undefined && category !== 'Normal' && category !== 'Underweight';
}

/**
 * Whether the plan shows medicine cards (US-07 AC6): only for a known age of
 * 18 or over. The plan and the form's medication sections both read this.
 */
export function medicinesShown(results: Pick<HealthResults, 'age' | 'knownMinor'>): boolean {
  return results.age !== undefined && !results.knownMinor;
}

/** Who the plan is for (US-07 AC6): a known age under 18 gets this one card instead of the plan. */
export const adultsOnlyCard = (): Suggestion => ({
  id: 'adults-only',
  category: 'general',
  priority: 'info',
  title: 'This plan is built for adults',
  description: 'The suggestions here, including medicines to discuss with a doctor, are designed for people aged 18 and over. For anyone younger, talk with their doctor.',
});

/** Attach clinical evidence (reason, guidelines, references) from `evidence`, a map of evidence.ts's shape. */
export function attachEvidence(suggestions: Suggestion[], evidence: Readonly<Record<string, SuggestionEvidence>>): Suggestion[] {
  for (const s of suggestions) {
    // Direct match first, then prefix match for screening variants (-overdue, -upcoming, -followup); -repeat reads -elevated's (US-06 AC21)
    const found = evidence[s.id]
      || evidence[s.id.replace(/-(?:overdue|upcoming|followup)$/, '').replace(/-repeat$/, '-elevated')];
    if (found) {
      // Supplement cards already surface the trial summary in their visible
      // `description`, so the "Why this suggestion?" expansion shows only the
      // study citations (references) — no duplicated reason prose. Clinical
      // cards keep the full reason + guidelines + references.
      if (s.category !== 'supplements') {
        s.reason = found.reason;
        s.guidelines = found.guidelines;
      }
      s.references = found.cardReferences ?? found.references;
    }
  }

  return suggestions;
}
