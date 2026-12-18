import { fileProfileToApi } from './file-inputs';
import { medicationsToInputs, measurementsToInputs, mergeLongitudinalInputs, screeningsToInputs } from './mappings';
import { localDay } from './merge';
import { excludedFields, withLabEgfr, type LabEgfr, type PlanInputs } from './plan-inputs';
import type { RoadmapFile } from './roadmap-file';
import type { HealthInputs } from './types';
import { validateHealthInputs } from './validation';

/** Form changes only. Each supplied list is the complete set of current answers. */
export interface RecordDraft {
  inputs?: Partial<HealthInputs>;
  medications?: Parameters<typeof medicationsToInputs>[0];
  screenings?: Parameters<typeof screeningsToInputs>[0];
}

/** A waist or pressure waiting for the grid has not been confirmed. */
export function confirmedInputs(inputs: Partial<HealthInputs>): Partial<HealthInputs> {
  const { waistCm: _waist, systolicBp: _sys, diastolicBp: _dia, ...rest } = inputs;
  return rest;
}

/** Keep the refused height for plan validation, but never lend it to the saved series. */
export function projectRecordDraft(file: RoadmapFile, saved: PlanInputs, lab: LabEgfr | null, now: Date, draft: RecordDraft) {
  const confirmed = confirmedInputs(draft.inputs ?? {});
  const effective = mergeLongitudinalInputs({
    ...measurementsToInputs([], fileProfileToApi(file.profile)), ...confirmed,
  }, saved.currentRows);
  const day = confirmed.creatinine === undefined ? saved.inputs.creatinineDay ?? null : null;
  const inputs = withLabEgfr(effective, day, lab, localDay(now));
  const invalid = new Set(excludedFields(validateHealthInputs(inputs, now)));
  const profile = { ...file.profile };
  for (const key of ['heightCm', 'birthYear', 'birthMonth', 'sex', 'alcohol'] as const) {
    if (key in confirmed && !invalid.has(key)) Object.assign(profile, { [key]: confirmed[key] });
  }
  const derived: PlanInputs = {
    ...saved, inputs,
    medications: draft.medications ? medicationsToInputs(draft.medications) : saved.medications,
    screenings: draft.screenings ? screeningsToInputs(draft.screenings, now) : saved.screenings,
  };
  return { profile, derived };
}
