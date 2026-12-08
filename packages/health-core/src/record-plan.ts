// The record plan (US-77): a second, explicit composition of the shared engine, beside the full plan
// (computePlan, plan.ts). It holds the record's own rows and a few plain numbers, the always-shown lifestyle
// cards with the protein target and its kidney step, and the supplement and skin cards. It imports the light
// files only, never the suggestion engine, the medicine cascades, the grades or the plan pipeline
// (record-plan-bundle.test.ts holds that). Every card and number equals the full plan's for the same record,
// built by the same functions (record-plan.test.ts). Screening cards and reminders are not composed here yet: they wait on their own table.
import { BP_MEASURE_EVIDENCE, SCOPE_AND_LIFESTYLE_EVIDENCE, SUPPLEMENT_AND_SKIN_EVIDENCE, WAIST_EVIDENCE } from './evidence-general';
import type { ApiMeasurement } from './mappings';
import { localDay } from './merge';
import { derivePlanInputs, derivePlanLabs, excludedFields, planInputsFrom, type PlanLab } from './plan-inputs';
import { planMeasures } from './plan-measures';
import type { RoadmapFile } from './roadmap-file';
import { adultsOnlyCard, attachEvidence } from './suggestions-context';
import { exerciseCard, fiberCard, measurementPrompts, proteinTargetCards, sleepCard } from './suggestions-lifestyle-always';
import { buildSupplementSuggestions } from './suggestions-supplements';
import type { HealthResults, Suggestion } from './types';
import type { MetricType, UnitSystem } from './units';
import { validateHealthInputs } from './validation';

/** The reasons of the cards the record plan shows: the general families only. */
const RECORD_EVIDENCE = { ...SCOPE_AND_LIFESTYLE_EVIDENCE, ...WAIST_EVIDENCE, ...BP_MEASURE_EVIDENCE, ...SUPPLEMENT_AND_SKIN_EVIDENCE };

/** The plain numbers the record plan shows, each equal to the full plan's result of the same name. A known minor's
 *  ideal body weight and protein target are withheld, as the full plan's payload withholds them (US-07 AC6). */
export type RecordMeasures = Pick<HealthResults, 'heightCm' | 'idealBodyWeight' | 'proteinTarget' | 'bmi' | 'waistToHeightRatio' | 'age' | 'knownMinor'>;

export interface RecordPlan {
  generatedAt: string;
  /** The user's local calendar day at `generatedAt`. */
  today: string;
  unitSystem: UnitSystem;
  /** The winning row per metric, as the full plan reads them. */
  currentRows: ApiMeasurement[];
  /** The latest row per other lab test, as the full plan lists them. */
  labs: PlanLab[];
  /** Input fields left out as out of range. */
  excluded: string[];
  /** The blood pressure is in `excluded` because the pair is the wrong way up. */
  pressureOrder?: boolean;
  measures: RecordMeasures;
  suggestions: Suggestion[];
}

/**
 * The record plan for `file` at `now`, or null when the record has no usable height (the full plan refuses
 * there too). Inputs are derived, validated and stripped exactly as the full plan does it. Pure: it reads the
 * record and writes nothing.
 */
export function computeRecordPlan(file: RoadmapFile, now = new Date(), unitOverrides?: Partial<Record<MetricType, UnitSystem>>): RecordPlan | null {
  const derived = derivePlanInputs(file, now);
  const validation = validateHealthInputs(derived.inputs, now);
  const inputs = planInputsFrom(derived.inputs, validation);
  if (!inputs) return null;
  const us = (metric: MetricType): UnitSystem => unitOverrides?.[metric] ?? derived.unitSystem;
  const measures = planMeasures(inputs, now);
  // A known age under 18 gets the one adults-only card, as in the full plan (US-07 AC6).
  const cards: Suggestion[] = measures.knownMinor ? [adultsOnlyCard()] : [
    ...measurementPrompts({ inputs, results: measures }),
    ...proteinTargetCards({ inputs, results: measures, us }),
    fiberCard(),
    exerciseCard(),
    sleepCard(),
    // Screening cards would stand here, in the full plan's order; none until their table exists.
    ...buildSupplementSuggestions({ unitSystem: derived.unitSystem }),
  ];
  // The eGFR the protein step read is never shown.
  const { eGFR: _eGFR, eGFRFromLab: _fromLab, idealBodyWeight, proteinTarget, ...shown } = measures;
  // planMeasures sets both or neither.
  const adult = measures.knownMinor || idealBodyWeight === undefined ? {} : { idealBodyWeight, proteinTarget };
  return {
    generatedAt: now.toISOString(),
    today: localDay(now),
    unitSystem: derived.unitSystem,
    currentRows: derived.currentRows,
    labs: derivePlanLabs(file),
    excluded: excludedFields(validation),
    ...(inputs.pressureOrder ? { pressureOrder: true } : {}),
    measures: { heightCm: inputs.heightCm, ...adult, ...shown },
    suggestions: attachEvidence(cards, RECORD_EVIDENCE),
  };
}
