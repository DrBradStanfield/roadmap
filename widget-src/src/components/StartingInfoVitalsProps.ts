// The vitals grid's props and its row config (StartingInfoVitals.tsx).

import type { MutableRefObject } from 'react';
import { type ApiMeasurement, BLOOD_PRESSURE_LABEL, type FormStage, METRIC_LABELS } from '@roadmap/health-core/mappings';
import type { HealthInputs } from '@roadmap/health-core/types';
import type { UnitSystem } from '@roadmap/health-core/units';
import type { PlanBasis } from '@roadmap/health-core/plan-basis';
import type { CorrectFn, Refused, SaveTask } from '../lib/matrix-save';
import type { VitalsPrefillFn } from './StartingInfoVitals';

export interface StartingInfoVitalsProps {
  /** Told whether the grid keeps any typed text, valid or not (US-62 AC11). */
  onHoldsText?: (holds: boolean) => void;
  /** Full per-metric history (filtered to vitals metrics). Latest-per-metric
   *  is insufficient — the matrix needs the timeline. */
  vitalsHistory: ApiMeasurement[];
  unitSystem: UnitSystem;
  /** Same handler used by BloodTestTimeline. Sends one task per day (SI
   *  values keyed by metricType, an ISO `yyyy-mm-dd` date) through
   *  `handleSaveLongitudinal`, which routes them; resolves with what was
   *  refused, slot by slot. */
  onSave: (tasks: SaveTask[]) => Promise<Refused>;
  /** Click-to-correct handler for saved single-value cells (weight / waist).
   *  Same prop the blood-test matrix uses. BP cells stay display-only (a
   *  sys/dia cell is ambiguous to correct in place). */
  onCorrectValue?: CorrectFn;
  /** At stage 1 the weight draft cell pulses until it holds a valid weight (US-62 AC13). */
  formStage: FormStage;
  /** What the plan was computed from (US-06 AC5): its age sets the
   *  blood-pressure target, its weight target (kg) the weight line and its
   *  validated height (cm) the waist line. Null until there is a plan. */
  plan: Pick<PlanBasis, 'age' | 'idealBodyWeight' | 'heightCm'> | null;
  /** A known minor, plan or no plan: no adult weight or BP target or colour (US-07 AC6). */
  knownMinor?: boolean;
  /** The weight cell's answer (`neverLands`: a past day's), its ref, and its rest: the landing (US-62 AC25b). */
  onWeightAnswered?: (neverLands?: boolean) => void;
  weightRef?: (el: HTMLInputElement | null) => void;
  rested?: () => void;
  /** The weight is asked beside the height (US-62 AC13): its row is left out, so it shows once. */
  withoutWeight?: boolean;
  /** Per-field unit overrides — clicking the weight/waist chip toggles
   *  just that metric's display unit (kg ↔ lbs, cm ↔ inches). */
  unitOverrides: Record<string, UnitSystem>;
  onToggleFieldUnit: (field: string) => void;
  /** This device's unit for a field before the record's applied (useUnits): a kept cell with no unit was typed in it. */
  startUnitOf?: (field: string) => UnitSystem;
  /** When provided, the matrix exposes an imperative `prefill(metric, value,
   *  fromUnit, date)` so the chatbot can inject a vitals value into the
   *  draft/backfill cell (highlighted, for the user to Save). Mirrors
   *  BloodTestTimeline's prefillRef seam — its presence also signals to the
   *  parent that the vitals matrix is mounted (the whole form shows), so chat
   *  edits should flash a cell here rather than silently set a plain field. */
  prefillRef?: MutableRefObject<VitalsPrefillFn | null>;
  /** Filled with the matrix's commit, so a lab upload commits the draft
   *  before its own save (US-03 AC5). */
  flushRef?: MutableRefObject<(() => Promise<void>) | null>;
  /** False until the table first shows: only the New column is drawn, the saved days wait (US-62 AC57). */
  drawSaved?: boolean;
}

// ── Row config ──────────────────────────────────────────────────────────

type SimpleRowConfig = {
  kind: 'simple';
  metric: 'weight' | 'waist';
  field: keyof HealthInputs;
  label: string;
};
type BpRowConfig = { kind: 'bp'; label: string };
export type RowConfig = SimpleRowConfig | BpRowConfig;

export const ROWS: RowConfig[] = [
  { kind: 'simple', metric: 'weight', field: 'weightKg', label: 'Weight' },
  { kind: 'simple', metric: 'waist', field: 'waistCm', label: METRIC_LABELS.waist },
  { kind: 'bp', label: BLOOD_PRESSURE_LABEL },
];
