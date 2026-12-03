// The plan from inputs in hand (US-30 AC10): validate, strip, calculate, and the basis the form reads.
// One function for both paths: computePlan calls it once it has read the file into inputs (the iPhone
// engine, the CLI, the hosted MCP, the chat), and the web page's HealthTool.tsx calls it with what it
// holds, typed values and answers not yet saved among them. Each caller builds its own inputs and its
// own blood pressure days; nothing from here on may differ. Its own file: plan.ts stays under 500 lines.
import { calculateHealthResults } from './calculations';
import { withPsaMeasurement, type ApiMeasurement } from './mappings';
import { planPsa } from './measurement-history';
import { withoutLimit } from './lab-limits';
import { planBasisOf, type PlanBasis } from './plan-basis';
import type { HealthInputs, HealthResults, MedicationInputs, ScreeningInputs, SuggestionInputs } from './types';
import type { MetricType, UnitSystem } from './units';
import { PRESSURE_ORDER, validateHealthInputs, type PressureDays } from './validation';

/**
 * What the plan computes from (US-07 AC11): the inputs with every field
 * validation refused left out, so the rest still plans. A pair left out as
 * swapped is marked `pressureOrder`, which turns the blood pressure prompt
 * into "check your reading". Null when the height itself is refused: no plan.
 * The plan, the web form and the iPhone all strip through this one rule.
 */
export function planInputsFrom(inputs: Partial<HealthInputs>, validation: ReturnType<typeof validateHealthInputs>): SuggestionInputs | null {
  const issues = validation.errors?.issues ?? [];
  const invalid = new Set(issues.map((i) => String(i.path[0])));
  if (invalid.has('heightCm')) return null;
  const stripped: Record<string, unknown> = { ...inputs };
  let limits = inputs.limits;
  // A field left out goes with its limit (US-12 AC20): an inverted pressure printed as a limit too.
  for (const field of invalid) { stripped[field] = undefined; limits = withoutLimit(limits, field).limits; }
  if (limits) stripped.limits = limits; else delete stripped.limits;
  if (issues.some((i) => i.message === PRESSURE_ORDER)) stripped.pressureOrder = true;
  return stripped as unknown as SuggestionInputs;
}

export interface PlanFromInputs {
  /** The inputs the plan reads, the lab's eGFR already chosen (withLabEgfr). */
  inputs: Partial<HealthInputs>;
  /** The day each blood pressure half was measured: the pair is judged only when both are one day's (US-02 AC8). */
  pressureDays: PressureDays;
  unitSystem: UnitSystem;
  medications: MedicationInputs;
  /** The person's answers; the prostate cards add the newest usable saved PSA from `psaRows` (US-06 AC14). */
  screenings: ScreeningInputs;
  psaRows: readonly ApiMeasurement[];
  /** Per-metric display units, the web's per-field toggles (US-05). */
  unitOverrides?: Partial<Record<MetricType, UnitSystem>>;
  /** One instant for the validation, the cards and the screening questions (US-23 AC6c). */
  now: Date;
}

/** The plan, or why there is none: `kept` is null when the height is refused, and `results` and `basis` with it.
 *  `basis`: what the form reads from the plan (US-06 AC5). */
export type InputsPlan = { validation: ReturnType<typeof validateHealthInputs> } & (
  | { kept: null; results: null; basis: null }
  | { kept: SuggestionInputs; results: HealthResults; basis: HealthResults & PlanBasis }
);

export function planFromInputs({ inputs, pressureDays, unitSystem, medications, screenings, psaRows, unitOverrides, now }: PlanFromInputs): InputsPlan {
  const validation = validateHealthInputs(inputs, pressureDays, now);
  // Sex is not required (US-07 AC8): a bad one is stripped like any field.
  const kept = planInputsFrom(inputs, validation);
  if (!kept) return { validation, kept, results: null, basis: null };
  const results = calculateHealthResults(kept, unitSystem, medications,
    withPsaMeasurement(screenings, planPsa(psaRows, now, screenings)), unitOverrides, now);
  return { validation, kept, results, basis: planBasisOf(kept, results, now) };
}
