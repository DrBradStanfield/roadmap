import type { MutableRefObject } from 'react';
import { type ApiMeasurement, BLOOD_PRESSURE_LABEL, type FormStage, METRIC_LABELS } from '@roadmap/health-core/mappings';
import type { HealthInputs } from '@roadmap/health-core/types';
import type { UnitSystem } from '@roadmap/health-core/units';
import type { CorrectFn, Refused, SaveTask } from '../lib/matrix-save';
import type { VitalsPrefillFn } from './StartingInfoVitals';

export interface StartingInfoVitalsProps {
  /** Includes invalid typed text. */
  onHoldsText?: (holds: boolean) => void;
  /** Full per-metric timeline for vitals, not just latest-per-metric. */
  vitalsHistory: ApiMeasurement[];
  unitSystem: UnitSystem;
  /** One task per day (yyyy-mm-dd). SI values keyed by metricType, refusals per slot. */
  onSave: (tasks: SaveTask[]) => Promise<Refused>;
  /** Weight and waist only. A systolic/diastolic cell is ambiguous to correct in place. */
  onCorrectValue?: CorrectFn;
  formStage: FormStage;
  /** neverLands is true when the answered weight is for a past day. */
  onWeightAnswered?: (neverLands?: boolean) => void;
  weightRef?: (el: HTMLInputElement | null) => void;
  /** Called when the weight cell comes to rest. */
  rested?: () => void;
  withoutWeight?: boolean;
  unitOverrides: Record<string, UnitSystem>;
  onToggleFieldUnit: (field: string) => void;
  /** Kept cells without a unit were typed in this device unit before the record was applied. */
  startUnitOf?: (field: string) => UnitSystem;
  /** A populated ref means the matrix is mounted. Chat edits go into a draft for the user to save. */
  prefillRef?: MutableRefObject<VitalsPrefillFn | null>;
  /** Exposes the matrix's commit so a lab upload flushes the draft before saving. */
  flushRef?: MutableRefObject<(() => Promise<void>) | null>;
  /** When false, only the New column renders and saved days wait. */
  drawSaved?: boolean;
}

type SimpleRowConfig = {
  kind: 'simple';
  metric: 'weight' | 'waist';
  field: keyof HealthInputs;
  label: string;
};
type BpRowConfig = { kind: 'bp'; label: string };
type RowConfig = SimpleRowConfig | BpRowConfig;

export const ROWS: RowConfig[] = [
  { kind: 'simple', metric: 'weight', field: 'weightKg', label: 'Weight' },
  { kind: 'simple', metric: 'waist', field: 'waistCm', label: METRIC_LABELS.waist },
  { kind: 'bp', label: BLOOD_PRESSURE_LABEL },
];
