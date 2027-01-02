import { currentValueRows } from './blood-tests';
import { lipidHistory, lipidReadings } from './lipid-readings';
import { RECORD_RETINOID_TEXT } from './card-wording-general';
import { BP_MEASURE_EVIDENCE, SCOPE_AND_LIFESTYLE_EVIDENCE, SUPPLEMENT_AND_SKIN_EVIDENCE, WAIST_EVIDENCE } from './evidence-general';
import { rawDose, type ApiMeasurement } from './mappings';
import { localDay } from './merge';
import { derivePlanInputs, derivePlanLabs, excludedFields, planInputsFrom, type PlanInputs, type PlanLab } from './plan-inputs';
import type { Comparator } from './lab-limits';
import { planMeasures } from './plan-measures';
import type { RoadmapFile } from './roadmap-file';
import { RECORD_SCREENING_VIEWS, recordScreeningCards, type ScreeningView } from './record-screening';
import { adultsOnlyCard, attachEvidence } from './suggestions-context';
import {
  RECORD_ALCOHOL_EVIDENCE, RECORD_SHORTER_REASONS, RECORD_SLEEP_FITNESS_EVIDENCE, fiberCard, recordAlcoholCards, recordFitnessCards, recordLipidDietCard, recordLowSaltCard, recordMeasurementPrompts, recordPotassiumCards, recordProteinCards, recordSleepCards,
} from './suggestions-lifestyle-always';
import { buildSupplementSuggestions } from './suggestions-supplements';
import type { HealthResults, Suggestion } from './types';
import type { MetricType, UnitSystem } from './units';
import { validateHealthInputs } from './validation';

const RETINOID = SUPPLEMENT_AND_SKIN_EVIDENCE['skin-retinoid'];
// Keep the prescription medicine out of both the reason and the sources.
const RECORD_RETINOID_EVIDENCE = {
  ...RETINOID,
  reason: RETINOID.reason.replace(' A randomised trial found Adapalene 0.3% comparable in efficacy to Tretinoin 0.05% for treating photoaging, with a similar safety profile.', ''),
  references: RETINOID.references.filter((r) => !/tretinoin/i.test(r.label)),
};

const RECORD_EVIDENCE = { ...SCOPE_AND_LIFESTYLE_EVIDENCE, ...WAIST_EVIDENCE, ...BP_MEASURE_EVIDENCE, ...SUPPLEMENT_AND_SKIN_EVIDENCE, ...RECORD_ALCOHOL_EVIDENCE, ...RECORD_SLEEP_FITNESS_EVIDENCE, ...RECORD_SHORTER_REASONS,
  'skin-retinoid': RECORD_RETINOID_EVIDENCE };

/** A known minor's ideal body weight and protein target are withheld. */
export type RecordMeasures = Pick<HealthResults, 'nonHdlCholesterol' | 'heightCm' | 'idealBodyWeight' | 'proteinTarget' | 'bmi' | 'waistToHeightRatio' | 'age' | 'knownMinor'>;

export interface RecordPlan {
  generatedAt: string;
  /** The user's local calendar day at generatedAt. */
  today: string;
  unitSystem: UnitSystem;
  currentRows: ApiMeasurement[];
  labs: PlanLab[];
  excluded: string[];
  /** The blood pressure is in `excluded` because the pair is the wrong way up. */
  pressureOrder?: boolean;
  measures: RecordMeasures;
  suggestions: Suggestion[];
  /** Screening cards follow the named authority's rule. Dr Brad's differing views are fixed on every plan. */
  screeningViews: readonly ScreeningView[];
}

/** `derived` must hold this record's inputs at `now`. No usable height means no plan. */
export function computeRecordPlan(file: RoadmapFile, now: Date, unitOverrides?: Partial<Record<MetricType, UnitSystem>>,
  derived: PlanInputs & Partial<Pick<RecordPlan, 'labs'>> = derivePlanInputs(file, rawDose, now)): RecordPlan | null {
  return recordPlanWithKidney(file, now, unitOverrides, derived)?.plan ?? null;
}

/** The supplement list uses the returned eGFR, outdated or not, and potassium to omit the fiber drink. */
export function recordPlanWithKidney(file: RoadmapFile, now: Date, unitOverrides: Partial<Record<MetricType, UnitSystem>> | undefined,
  derived: PlanInputs & Partial<Pick<RecordPlan, 'labs'>>):
  { plan: RecordPlan; eGFR: number | undefined; egfrComparator?: Comparator | undefined; highPotassium: boolean } | null {
  const validation = validateHealthInputs(derived.inputs, now);
  const inputs = planInputsFrom(derived.inputs, validation);
  if (!inputs) return null;
  const us = (metric: MetricType): UnitSystem => unitOverrides?.[metric] ?? derived.unitSystem;
  const measures = planMeasures(inputs, now);
  const { nonHdl } = lipidReadings(inputs, lipidHistory(currentValueRows(file)));
  // The full plan's crisis, follow-up, raised-PSA and bleeding cards stay on the web.
  const cards: Suggestion[] = measures.knownMinor ? [adultsOnlyCard()] : [
    ...recordMeasurementPrompts({ inputs, results: measures }),
    ...recordProteinCards({ inputs, results: measures, us }),
    recordLowSaltCard(),
    fiberCard(),
    ...recordPotassiumCards(measures.eGFR, inputs),
    recordLipidDietCard(),
    ...recordAlcoholCards(inputs.alcohol),
    ...recordFitnessCards(),
    ...recordSleepCards(derived.unitSystem),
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
    measures: { heightCm: inputs.heightCm, ...adult, ...shown, ...(nonHdl !== undefined && { nonHdlCholesterol: nonHdl }) },
    // Keep screening cards out of RECORD_EVIDENCE so attachEvidence preserves the authority's reason.
    suggestions: attachEvidence(cards, RECORD_EVIDENCE),
    screeningViews: RECORD_SCREENING_VIEWS,
  };
  return { plan, eGFR: measures.eGFR, egfrComparator: inputs.limits?.labEgfr?.comparator, highPotassium: !!inputs.highPotassium };
}
