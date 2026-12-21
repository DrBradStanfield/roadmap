// The record plan (US-77): a second, explicit composition of the shared engine, beside the full plan
// (computePlan, plan.ts). It holds the record's own rows and a few plain numbers, the always-shown lifestyle
// cards with the protein target and its kidney step, and the supplement and skin cards. It imports the light
// files only, never the suggestion engine, the medicine cascades, the grades or the plan pipeline
// (record-plan-bundle.test.ts holds that). Every card and number equals the full plan's for the same record,
// built by the same functions (record-plan.test.ts), but for screening: its cards follow a named authority's rule
// by age and sex (record-screening.ts), and Dr Brad's view, where his rule differs, rides on every plan as fixed
// notes. Its own too: short sleep and fitness cards in place of the one sleep and one exercise card, and the
// protein card's words (same grams), and the retinoid card's words without the prescription medicine. No card here is
// raised by a value or a symptom answer: the full plan's crisis, follow-up, raised-PSA and bleeding cards stay on the
// web (US-77 AC15, AC16). Reminders are not composed here.
import { RECORD_RETINOID_TEXT } from './card-wording-general';
import { BP_MEASURE_EVIDENCE, SCOPE_AND_LIFESTYLE_EVIDENCE, SUPPLEMENT_AND_SKIN_EVIDENCE, WAIST_EVIDENCE } from './evidence-general';
import type { ApiMeasurement } from './mappings';
import { localDay } from './merge';
import { derivePlanInputs, derivePlanLabs, excludedFields, planInputsFrom, type PlanInputs, type PlanLab } from './plan-inputs';
import { planMeasures } from './plan-measures';
import type { RoadmapFile } from './roadmap-file';
import { RECORD_SCREENING_VIEWS, recordScreeningCards, type ScreeningView } from './record-screening';
import { adultsOnlyCard, attachEvidence } from './suggestions-context';
import {
  RECORD_ALCOHOL_EVIDENCE, RECORD_SHORTER_REASONS, RECORD_SLEEP_FITNESS_EVIDENCE, fiberCard, recordAlcoholCards, recordFitnessCards, recordLipidDietCard, recordLowSaltCard, recordMeasurementPrompts, recordPotassiumCards, recordProteinCards, recordSleepCards,
} from './suggestions-lifestyle-always';
import { buildSupplementSuggestions } from './suggestions-supplements';
import type { DrinkWarningRecord } from './supplement-list';
import type { HealthResults, Suggestion } from './types';
import type { MetricType, UnitSystem } from './units';
import { validateHealthInputs } from './validation';

/** The retinoid card's reason and sources without the prescription medicine (US-77 AC8): the full plan's, less the
 *  sentence and the source that name it. */
const RETINOID = SUPPLEMENT_AND_SKIN_EVIDENCE['skin-retinoid'];
const RECORD_RETINOID_EVIDENCE = {
  ...RETINOID,
  reason: RETINOID.reason.replace(' A randomised trial found Adapalene 0.3% comparable in efficacy to Tretinoin 0.05% for treating photoaging, with a similar safety profile.', ''),
  references: RETINOID.references.filter((r) => !/tretinoin/i.test(r.label)),
};

/** The reasons of the cards the record plan shows: the general families only. */
const RECORD_EVIDENCE = { ...SCOPE_AND_LIFESTYLE_EVIDENCE, ...WAIST_EVIDENCE, ...BP_MEASURE_EVIDENCE, ...SUPPLEMENT_AND_SKIN_EVIDENCE, ...RECORD_ALCOHOL_EVIDENCE, ...RECORD_SLEEP_FITNESS_EVIDENCE, ...RECORD_SHORTER_REASONS,
  'skin-retinoid': RECORD_RETINOID_EVIDENCE };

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
  /** Dr Brad's view where his screening rule differs from the authority's: the same notes on every plan, whatever
   *  the person's age, sex or values. The app shows them in the screening section, beside the cards. */
  screeningViews: readonly ScreeningView[];
}

/**
 * The record plan for `file` at `now`, or null when the record has no usable height (the full plan refuses
 * there too). Inputs are derived, validated and stripped exactly as the full plan does it. Pure: it reads the
 * record and writes nothing. `derived`: the record's inputs at `now`, when the caller has them already.
 */
export function computeRecordPlan(file: RoadmapFile, now = new Date(), unitOverrides?: Partial<Record<MetricType, UnitSystem>>,
  derived: PlanInputs & Partial<Pick<RecordPlan, 'labs'>> = derivePlanInputs(file, now)): RecordPlan | null {
  return recordPlanWithKidney(file, now, unitOverrides, derived)?.plan ?? null;
}

/** The record plan and the eGFR its potassium gate read, which the plan never shows: the screen's supplement list
 *  reads it to leave out the drink its warning covers (US-80 AC26). */
export function recordPlanWithKidney(file: RoadmapFile, now: Date, unitOverrides: Partial<Record<MetricType, UnitSystem>> | undefined,
  derived: PlanInputs & Partial<Pick<RecordPlan, 'labs'>>): { plan: RecordPlan; kidney: DrinkWarningRecord } | null {
  const validation = validateHealthInputs(derived.inputs, now);
  const inputs = planInputsFrom(derived.inputs, validation);
  if (!inputs) return null;
  const us = (metric: MetricType): UnitSystem => unitOverrides?.[metric] ?? derived.unitSystem;
  const measures = planMeasures(inputs, now);
  // A known age under 18 gets the one adults-only card, as in the full plan (US-07 AC6).
  const cards: Suggestion[] = measures.knownMinor ? [adultsOnlyCard()] : [
    ...recordMeasurementPrompts({ inputs, results: measures }),
    ...recordProteinCards({ inputs, results: measures, us }),
    // Main's order around fiber: low salt, fiber, potassium, the lipid diet, then alcohol; low salt and the lipid diet
    // for every adult here, with no trigger (Brad 2026-12-09); potassium under main's own eGFR gate (Brad 2026-12-10).
    recordLowSaltCard(),
    fiberCard(),
    ...recordPotassiumCards(measures.eGFR, inputs.labEgfrOutdated),
    recordLipidDietCard(),
    ...recordAlcoholCards(inputs.alcohol),
    ...recordFitnessCards(),
    ...recordSleepCards(derived.unitSystem),
    // Screening cards stand here, in the full plan's order: by the named authority's rule (record-screening.ts).
    ...recordScreeningCards(inputs, inputs.sex, derived.screenings, now),
    ...buildSupplementSuggestions({ unitSystem: derived.unitSystem }).map((card) => (card.id === 'skin-retinoid' ? { ...card, description: RECORD_RETINOID_TEXT } : card)),
  ];
  // The eGFR the protein step and the potassium gate read is never shown.
  const { eGFR: _eGFR, eGFRFromLab: _fromLab, idealBodyWeight, proteinTarget, ...shown } = measures;
  // planMeasures sets both or neither.
  const adult = measures.knownMinor || idealBodyWeight === undefined ? {} : { idealBodyWeight, proteinTarget };
  const plan: RecordPlan = {
    generatedAt: now.toISOString(),
    today: localDay(now),
    unitSystem: derived.unitSystem,
    currentRows: derived.currentRows,
    labs: derived.labs ?? derivePlanLabs(file),
    excluded: excludedFields(validation),
    ...(inputs.pressureOrder ? { pressureOrder: true } : {}),
    measures: { heightCm: inputs.heightCm, ...adult, ...shown },
    // A screening card carries its authority's reason, which has no entry in RECORD_EVIDENCE, so attachEvidence keeps it.
    suggestions: attachEvidence(cards, RECORD_EVIDENCE),
    screeningViews: RECORD_SCREENING_VIEWS,
  };
  return { plan, kidney: { eGFR: measures.eGFR, egfrOutdated: inputs.labEgfrOutdated === true } };
}
