// The record plan (US-77): a second, explicit composition of the shared engine, beside the full plan
// (computePlan, plan.ts). It holds the record's own rows and a few plain numbers, the always-shown lifestyle
// cards with the protein target and its kidney step, and the supplement and skin cards. It imports the light
// files only, never the suggestion engine, the medicine cascades, the grades or the plan pipeline
// (record-plan-bundle.test.ts holds that). Every card and number equals the full plan's for the same record
// (record-plan.test.ts). Screening cards and reminders are not composed here yet: they wait on their own table.
import { calculateAge, calculateBMI, calculateIBW, knownMinorOf } from './calc-basic';
import { proteinText } from './card-wording-general';
import { BP_MEASURE_EVIDENCE, SCOPE_AND_LIFESTYLE_EVIDENCE, SUPPLEMENT_AND_SKIN_EVIDENCE, WAIST_EVIDENCE } from './evidence-general';
import { egfrResult, getProteinRate } from './kidney';
import { limitOf } from './lab-limits';
import type { ApiMeasurement } from './mappings';
import { localDay } from './merge';
import { derivePlanInputs, derivePlanLabs, excludedFields, planInputsFrom, type PlanLab } from './plan-inputs';
import type { RoadmapFile } from './roadmap-file';
import { adultsOnlyCard, attachEvidence, fmtMetric } from './suggestions-context';
import { exerciseCard, fiberCard, measurementPrompts, sleepCard } from './suggestions-lifestyle-always';
import { buildSupplementSuggestions } from './suggestions-supplements';
import type { HealthResults, Suggestion, SuggestionInputs } from './types';
import { EGFR_THRESHOLDS, waistToHeightRatio, type MetricType, type UnitSystem } from './units';
import { validateHealthInputs } from './validation';

/** The reasons of the cards the record plan shows: the general families only. */
const RECORD_EVIDENCE = { ...SCOPE_AND_LIFESTYLE_EVIDENCE, ...WAIST_EVIDENCE, ...BP_MEASURE_EVIDENCE, ...SUPPLEMENT_AND_SKIN_EVIDENCE };

/** The plain numbers the record plan shows, each equal to the full plan's result of the same name. */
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

/** The measures, with the eGFR the protein step reads (the lab's or one worked out from creatinine, never shown). */
function measuresOf(inputs: SuggestionInputs, now: Date): RecordMeasures & Pick<HealthResults, 'eGFR'> {
  // Ideal body weight and protein need sex (US-07 AC8).
  const ibw = inputs.sex ? calculateIBW(inputs.heightCm, inputs.sex) : undefined;
  const age = inputs.birthYear ? calculateAge(inputs.birthYear, inputs.birthMonth ?? 1, now) : undefined;
  const { eGFR } = egfrResult(inputs, age, now);
  return {
    heightCm: inputs.heightCm,
    // Below an eGFR of 45 the target drops to 1.0 g per kg (getProteinRate).
    ...(ibw !== undefined ? { idealBodyWeight: Math.round(ibw * 10) / 10, proteinTarget: Math.round(ibw * getProteinRate(eGFR)) } : {}),
    ...(inputs.weightKg ? { bmi: Math.round(calculateBMI(inputs.weightKg, inputs.heightCm) * 10) / 10 } : {}),
    ...(inputs.waistCm ? { waistToHeightRatio: waistToHeightRatio(inputs.waistCm, inputs.heightCm) } : {}),
    ...(age !== undefined ? { age } : {}),
    ...(knownMinorOf(inputs, now) ? { knownMinor: true as const } : {}),
    ...(eGFR !== undefined ? { eGFR } : {}),
  };
}

/** The protein-target card. Its text compares the eGFR with the threshold constants: below 45 the lower target;
 *  an exact eGFR of 45 to 59 (never a lab limit) the kidney caution at the same target; else the standard text. */
function proteinCard(inputs: SuggestionInputs, measures: ReturnType<typeof measuresOf>, us: (metric: MetricType) => UnitSystem): Suggestion[] {
  const { idealBodyWeight, proteinTarget, eGFR } = measures;
  if (idealBodyWeight === undefined || proteinTarget === undefined) return [];
  const kidney = eGFR === undefined ? 'standard'
    : eGFR < EGFR_THRESHOLDS.mildlyDecreased ? 'low'
    : eGFR < EGFR_THRESHOLDS.lowNormal && !limitOf(inputs, 'labEgfr') ? 'reduced'
    : 'standard';
  return [{
    id: 'protein-target',
    category: 'nutrition',
    priority: 'info',
    title: `Daily protein target: ${proteinTarget}g`,
    description: proteinText(kidney, proteinTarget, fmtMetric('weight', idealBodyWeight, us('weight'))),
  }];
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
  const measures = measuresOf(inputs, now);
  // A known age under 18 gets the one adults-only card, as in the full plan (US-07 AC6).
  const cards: Suggestion[] = measures.knownMinor ? [adultsOnlyCard()] : [
    ...measurementPrompts({ inputs, results: measures }),
    ...proteinCard(inputs, measures, us),
    fiberCard(),
    exerciseCard(),
    sleepCard(),
    // Screening cards would stand here, in the full plan's order; none until their table exists.
    ...buildSupplementSuggestions({ unitSystem: derived.unitSystem }),
  ];
  const { eGFR: _unseen, ...shown } = measures;
  return {
    generatedAt: now.toISOString(),
    today: localDay(now),
    unitSystem: derived.unitSystem,
    currentRows: derived.currentRows,
    labs: derivePlanLabs(file),
    excluded: excludedFields(validation),
    ...(inputs.pressureOrder ? { pressureOrder: true } : {}),
    measures: shown,
    suggestions: attachEvidence(cards, RECORD_EVIDENCE),
  };
}
