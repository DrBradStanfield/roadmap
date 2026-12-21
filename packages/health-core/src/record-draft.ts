import { fileProfileToApi } from './file-inputs';
import { PREFILL_FIELDS, type ApiMeasurement, medicationsToInputs, measurementsToInputs, mergeLongitudinalInputs, screeningsToInputs } from './mappings';
import { savedDoseMg } from './chat-edit-dose';
import { dayOf, localDay } from './merge';
import { excludedFields, withLabEgfr, type LabEgfr, type PlanInputs } from './plan-inputs';
import type { RoadmapFile } from './roadmap-file';
import { unitSystemOf } from './units';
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

/** A typed creatinine counts as today's. The plan and chat use the same lab comparison. */
export function projectFormInputs(inputs: Partial<HealthInputs>, rows: readonly Pick<ApiMeasurement, 'metricType' | 'value' | 'comparator' | 'recordedAt'>[],
  lab: LabEgfr | null, now: Date, defaults: Partial<HealthInputs> = {}) {
  const confirmed = confirmedInputs(inputs);
  const effectiveInputs = mergeLongitudinalInputs({ ...defaults, ...confirmed }, rows);
  const saved = rows.find(row => row.metricType === 'creatinine');
  const day = confirmed.creatinine === undefined && saved ? dayOf(saved.recordedAt) : null;
  return { confirmed, effectiveInputs, planInputs: withLabEgfr(effectiveInputs, day, lab, localDay(now)) };
}

/** Keep the refused height for plan validation, but never lend it to the saved series. */
export function projectRecordDraft(file: RoadmapFile, saved: PlanInputs, lab: LabEgfr | null, now: Date, draft: RecordDraft) {
  const { confirmed, planInputs: inputs } = projectFormInputs(draft.inputs ?? {}, saved.currentRows, lab, now,
    measurementsToInputs([], fileProfileToApi(file.profile)));
  const invalid = new Set(excludedFields(validateHealthInputs(inputs, now)));
  const profile = { ...file.profile };
  for (const key of [...PREFILL_FIELDS, 'unitSystem'] as const) {
    if (key in confirmed && !invalid.has(key)) Object.assign(profile, { [key]: confirmed[key] });
  }
  const derived: PlanInputs = {
    ...saved, inputs, unitSystem: unitSystemOf(profile),
    medications: draft.medications ? medicationsToInputs(draft.medications, savedDoseMg) : saved.medications,
    screenings: draft.screenings ? screeningsToInputs(draft.screenings, now) : saved.screenings,
  };
  return { profile, derived, medications: draft.medications };
}
