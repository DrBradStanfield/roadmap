import { currentValueRows } from './blood-tests';
import { missingPlanInputs } from './calculations';
import { FIELD_UNITS, METRIC_LABELS, METRIC_TO_FIELD, type ApiMeasurement } from './mappings';
import { cmpStr, localDay } from './merge';
import { planFromInputs } from './plan-from-inputs';
import { planMedications, savedDoseMg } from './chat-edit-dose';
import { derivePlanInputs, derivePlanLabs, excludedFields, type PlanLab, type PlanParts } from './plan-inputs';
import type { PlanBasis } from './plan-basis';
import { refLineFor } from './reference-hints';
import { computeReminderSchedule, type ReminderScheduleItem } from './reminder-schedule';
import { REPO_URL, SCHEMA_URL } from './repo-links';
import { BASE_SCHEMA_VERSION, type RoadmapFile } from './roadmap-file';
import {
  LIMIT_NOT_GRADED, comparatorOf, egfrAsPrinted, formatValue, limitOf, limitSIText, withComparator,
  type Comparator, type LimitField,
} from './lab-limits';
import type { HealthInputs, HealthResults } from './types';
import { UNIT_DEFS, type MetricType, type UnitSystem } from './units';
import { formatGradedReading, formatGradedValue, getDisplayLabel } from './units-display';
import { getValidationErrors } from './validation';

export { derivePlanInputs, labEgfrFrom, labEgfrOf, highPotassiumOf, planInputsFrom, withLabEgfr, type LabEgfr, type PlanLab } from './plan-inputs';

/** Kill switch: set false if the repo 404s so agent surfaces stop naming repo URLs. */
export const REPO_PUBLIC = true;

export const PLAN_INSTRUCTION =
  'Present this plan in your own words if you like, but keep it faithful: each suggestion’s hedged wording ' +
  '("may support", "evidence suggests") is calibrated — never upgrade it into a recommendation — and every ' +
  'reference stays attached to the suggestion it belongs to. This is educational, not medical advice: say so, and ' +
  'tell the user to take it to their doctor. When the plan holds only the `adults-only` card, do not grade the ' +
  'person’s values against adult targets and do not suggest medicines; point them to their doctor. When ' +
  '`profile.needsSex` is not empty, the record has no sex: those parts are missing, not normal. Do not work them out ' +
  'yourself; tell the user they need their sex, and ask for it. A value with a `comparator` ("> 60", "< 5") is a lab ' +
  'limit, not the number: say it as printed, never as an exact value, and when `inputs.limits` marks it `graded: false` ' +
  'the plan could not grade it against its cutoff.';

/** Show one plain line plus a hint, never a stack. */
export class PlanError extends Error {
  constructor(message: string, readonly hint: string) {
    super(message);
    this.name = 'PlanError';
  }
}

export { oneLine, printable } from './one-line';

export interface Plan extends PlanParts {
  // The plan is written out whole, so the compiler refuses the lab results here.
  labFacts?: never;
  generatedAt: string;
  /** The user’s local calendar day at generatedAt. */
  today: string;
  results: HealthResults;
  due: ReminderScheduleItem[];
  labs: PlanLab[];
  /** Fields displayed but never fed to the plan. */
  excluded: string[];
  /** Blood pressure was excluded because the day’s pair is the wrong way up. */
  pressureOrder?: boolean;
}

export const PRESSURE_EXCLUDED = 'the top number is not above the bottom one, so the plan ignores this day’s blood pressure';

export function computePlan(file: RoadmapFile, now = new Date(), unitOverrides?: Partial<Record<MetricType, UnitSystem>>): Plan {
  return planAndBasis(file, now, unitOverrides).plan;
}

/** The basis stays out of the Plan JSON the bridge reads. */
export function planAndBasis(file: RoadmapFile, now: Date, unitOverrides?: Partial<Record<MetricType, UnitSystem>>): { plan: Plan; basis: PlanBasis } {
  const { labFacts: _kept, ...derived } = { ...derivePlanInputs(file, savedDoseMg, now), medications: planMedications(file.medications, savedDoseMg) };
  // Prostate cards read the newest usable saved PSA. Keep the record’s answers in `screenings`.
  const plan = planFromInputs({
    inputs: derived.inputs, unitSystem: derived.unitSystem, medications: derived.medications, screenings: derived.screenings,
    psaRows: currentValueRows(file) as ApiMeasurement[], unitOverrides, now,
  });
  const { validation } = plan;
  if (!plan.kept) {
    throw new PlanError(
      `This record has no usable height (${getValidationErrors(validation.errors!).heightCm})`,
      'The plan needs it. Ask the user for their height and set it on the record — with `update_profile` if you ' +
        'have it, otherwise in the app — then run this again.',
    );
  }
  const { pressureOrder, ...inputs } = plan.kept;
  return { basis: plan.basis, plan: {
    ...derived,
    inputs,
    excluded: excludedFields(validation),
    ...(pressureOrder ? { pressureOrder } : {}),
    generatedAt: now.toISOString(),
    today: localDay(now),
    results: plan.results,
    due: computeReminderSchedule(file, now),
    labs: derivePlanLabs(file),
  } };
}


/** A lab limit's value may already include its comparator. */
export type DisplayRow = { id: string; label: string; value: unknown; unit: string; date: string; excluded?: boolean; excludedReason?: string; comparator?: Comparator; notGraded?: string };

export function shownValue(row: DisplayRow): string {
  return typeof row.value === 'number' && row.comparator ? withComparator(String(row.value), row.comparator) : String(row.value);
}

/** Keep the row id here. This is where readers find it for correct --id. */
export function currentValues(plan: Plan) {
  const excluded = new Set<string | undefined>(plan.excluded);
  return plan.currentRows
    .filter((row) => row.metricType in UNIT_DEFS)
    .map((row) => {
      const metric = row.metricType as MetricType;
      // Keep lipids with a "<X" line, HbA1c and Lp(a) on the same side of the grade line as the cards.
      const line = refLineFor(metric);
      const limit = limitOf(plan.inputs, METRIC_TO_FIELD[row.metricType]);
      return {
        id: row.id,
        metric: row.metricType,
        label: METRIC_LABELS[row.metricType] ?? row.metricType,
        value: row.comparator
          ? formatValue(metric, row.value, plan.unitSystem, row.comparator)
          : line === undefined
          ? formatGradedReading(metric, row.value, plan.unitSystem, plan.inputs.sex)
          : formatGradedValue(metric, row.value, plan.unitSystem, line),
        ...comparatorOf(row),
        ...(limit && !limit.graded ? { notGraded: LIMIT_NOT_GRADED } : {}),
        unit: getDisplayLabel(metric, plan.unitSystem),
        date: String(row.recordedAt ?? '').slice(0, 10),
        excluded: excluded.has(METRIC_TO_FIELD[row.metricType]) || undefined,
        excludedReason: plan.pressureOrder && row.metricType.endsWith('_bp') ? PRESSURE_EXCLUDED : undefined,
      };
    })
    .sort((a, b) => cmpStr(a.label, b.label));
}

export function dueSplit(plan: Plan): { overdue: ReminderScheduleItem[]; upcoming: ReminderScheduleItem[] } {
  const sorted = [...plan.due].sort((a, b) => cmpStr(a.dueAt, b.dueAt));
  return {
    overdue: sorted.filter((i) => i.dueAt <= plan.today),
    upcoming: sorted.filter((i) => i.dueAt > plan.today),
  };
}

export const NEEDS_SEX: readonly string[] = [
  'profile.idealBodyWeightKg and profile.proteinTargetG (null) and the protein-target suggestion',
  'profile.eGFR when it would be calculated from creatinine (a lab-printed eGFR still shows, but with a newer creatinine it opens no potassium advice)',
  'the low-HDL suggestion: its line differs by sex',
  'the sex-specific screening suggestions and reminders: breast, cervical, prostate, endometrial and bone density',
];

/** Show even ungraded limits as printed in SI, never as the representative used for grading. */
function limitedInputs(inputs: Partial<HealthInputs>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...inputs };
  for (const [field, limit] of Object.entries(inputs.limits ?? {})) out[field] = limitSIText(field as LimitField, limit);
  return out;
}

/** The agent-facing shape. Field names are stable. Add, never rename. */
export function planPayload(plan: Plan) {
  const { overdue, upcoming } = dueSplit(plan);
  // A known minor’s raw values stay. Adult readings are null.
  const adult = plan.results.knownMinor ? null : plan.results;
  return {
    instruction: PLAN_INSTRUCTION,
    schemaVersion: BASE_SCHEMA_VERSION,
    generatedAt: plan.generatedAt,
    today: plan.today,
    unitSystem: plan.unitSystem,
    units: FIELD_UNITS,
    profile: {
      sex: plan.inputs.sex ?? null,
      age: plan.results.age ?? null,
      heightCm: plan.results.heightCm,
      bmi: plan.results.bmi ?? null,
      bmiCategory: adult?.bmiCategory ?? null,
      waistToHeightRatio: plan.results.waistToHeightRatio ?? null,
      // Show a lab eGFR limit as printed, never as the plan’s representative.
      eGFR: egfrAsPrinted(plan.inputs, adult) ?? null,
      idealBodyWeightKg: adult?.idealBodyWeight ?? null,
      proteinTargetG: adult?.proteinTarget ?? null,
      // Keep needsSex inside the free-form profile so tools/list stays frozen.
      needsSex: plan.inputs.sex ? [] : NEEDS_SEX,
    },
    inputs: limitedInputs(plan.inputs),
    missingInputs: missingPlanInputs(plan.inputs),
    currentValues: currentValues(plan),
    labValues: plan.labs,
    medications: plan.medications,
    screenings: plan.screenings,
    due: { overdue, upcoming },
    suggestions: plan.results.suggestions.map((s) => ({
      id: s.id,
      category: s.category,
      priority: s.priority,
      title: s.title,
      description: s.description,
      ingredients: s.ingredients ?? [],
      // Omit the product link. A plugin must never serve ads.
      // Evidence lives in references and guidelines, never in link.
      reason: s.reason ?? null,
      guidelines: s.guidelines ?? [],
      references: s.references ?? [],
    })),
    source: REPO_PUBLIC
      ? { repo: REPO_URL, schema: SCHEMA_URL, tool: 'tools/get-plan.ts', docs: 'docs/agent-access.md' }
      : { repo: null, schema: null },
  };
}

export function renderJson(plan: Plan): string {
  return JSON.stringify(planPayload(plan), null, 2);
}
