import { calculateHealthResults } from './calculations';
import { withPsaMeasurement, type ApiMeasurement } from './mappings';
import { lipidHistory } from './lipid-readings';
import { planPsa } from './measurement-history';
import { planBasisOf, type PlanBasis } from './plan-basis';
import type { HealthInputs, HealthResults, MedicationInputs, ScreeningInputs, SuggestionInputs } from './types';
import type { MetricType, UnitSystem } from './units';
import { planInputsFrom } from './plan-inputs';
import { validateHealthInputs } from './validation';

export interface PlanFromInputs {
  // If present, lab eGFR must already be chosen by withLabEgfr.
  // Blood pressure must be one day's pair.
  inputs: Partial<HealthInputs>;
  unitSystem: UnitSystem;
  medications: MedicationInputs;
  screenings: ScreeningInputs;
  // All active measurements for dated lipids and the newest usable saved PSA.
  potassium?: SuggestionInputs['potassium'];
  psaRows: readonly ApiMeasurement[];
  unitOverrides?: Partial<Record<MetricType, UnitSystem>>;
  // One instant for validation, cards and screening questions.
  now: Date;
}

// kept is null when height is refused. Invalid sex alone does not block the plan.
export type InputsPlan = { validation: ReturnType<typeof validateHealthInputs> } & (
  | { kept: null; results: null; basis: null }
  | { kept: SuggestionInputs; results: HealthResults; basis: HealthResults & PlanBasis }
);

export function planFromInputs({ inputs, unitSystem, medications, screenings, potassium, psaRows, unitOverrides, now }: PlanFromInputs): InputsPlan {
  const validation = validateHealthInputs(inputs, now);
  const kept = planInputsFrom(inputs, validation);
  if (!kept) return { validation, kept, results: null, basis: null };
  const results = calculateHealthResults({ ...kept, potassium }, unitSystem, medications,
    withPsaMeasurement(screenings, planPsa(psaRows, now, screenings, kept), kept, now), unitOverrides, now, { lipidHistory: lipidHistory(psaRows) });
  return { validation, kept, results, basis: planBasisOf(kept, results, now) };
}
