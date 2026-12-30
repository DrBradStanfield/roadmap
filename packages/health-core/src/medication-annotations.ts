import type { FileMedication } from './roadmap-file';
import { medicineClassLabel } from './record-medicine-rows';
import { isTakingDrug } from './history-change';
import { isEscalationKey } from './upsert-schemas';
import { stampInstant } from './merge';
import { compareStored } from './record-time';
import { compareRecordedAt } from './measurement-history';

const MED_CHART_MAP: Record<string, string[]> = {
  statin: ['ldl', 'apob', 'total_cholesterol'],
  ezetimibe: ['ldl', 'apob', 'total_cholesterol'],
  bempedoic_acid: ['ldl', 'apob', 'total_cholesterol'],
  pcsk9i: ['ldl', 'apob', 'total_cholesterol'],
  glp1: ['hba1c', 'weight', 'triglycerides'],
  sglt2i: ['hba1c', 'weight'],
  metformin: ['hba1c'],
};

export const MEDICATION_NAMES: Record<string, string> = {
  statin: 'Statin', ezetimibe: 'Ezetimibe', statin_escalation: 'Statin higher dose or switch', pcsk9i: 'PCSK9 inhibitor',
  bempedoic_acid: 'Bempedoic acid', glp1: 'GLP-1 medication', glp1_escalation: 'GLP-1 higher dose or switch',
  sglt2i: 'SGLT2 inhibitor', metformin: 'Metformin',
};

export interface MedicationChange {
  id: string;
  medicationKey: string;
  drugName: string;
  doseValue: number | null;
  doseUnit: string | null;
  changeType: string;
  /** Recording time, which may differ from the treatment date. */
  recordedAt: string;
}

// Oldest first. Keep excluded rows in the file.
export function medicationChanges(rows: FileMedication[]): MedicationChange[] {
  // Escalation rows are answers, not medication changes.
  return rows
    .filter(h => Object.prototype.hasOwnProperty.call(ACTIONS, h.changeType ?? '')
      && typeof h.medicationKey === 'string' && !isEscalationKey(h.medicationKey) && typeof h.drugName === 'string'
      && Number.isFinite(recordedTime(h.updatedAt)))
    .map(h => ({
      id: h.id, medicationKey: h.medicationKey, drugName: h.drugName,
      doseValue: h.doseValue, doseUnit: h.doseUnit,
      changeType: h.changeType!, recordedAt: h.updatedAt,
    }))
    .sort((a, b) => compareRecordedAt(a.recordedAt, b.recordedAt) || compareStored(a.id, b.id));
}

export interface ChartAnnotation {
  id: string;
  /** Epoch ms. */
  date: number;
  label: string;
}

const ACTIONS: Record<string, string> = {
  started: 'Recorded start:',
  stopped: 'Recorded stop:',
  dose_changed: 'Recorded dose change:',
  switched: 'Recorded switch to:',
};

// Dates and midnight UTC (Z) stamps sit at local midnight.
// Other stamps keep their instant, parsed by stampInstant so V8 and JavaScriptCore agree.
export function recordedTime(recordedAt: string): number {
  const instant = stampInstant(recordedAt);
  const day = /^(\d{4})-(\d{2})-(\d{2})(?:[Tt]00:00:00(?:\.0+)?[Zz])?$/.exec(recordedAt);
  // A day the calendar lacks is no time, in either branch.
  if (!day || !Number.isFinite(instant)) return instant;
  return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime();
}

// Never infer a treatment timeline from merged order.
export function medicationAnnotations(history: MedicationChange[]): Record<string, ChartAnnotation[]> {
  const map: Record<string, ChartAnnotation[]> = {};
  for (const h of history) {
    const metrics = MED_CHART_MAP[h.medicationKey];
    const action = ACTIONS[h.changeType];
    const date = recordedTime(h.recordedAt);
    if (!Array.isArray(metrics) || typeof action !== 'string' || !Number.isFinite(date)) continue;
    // Stops saved as 'none' do not retain the old drug.
    const name = typeof h.drugName !== 'string' || !isTakingDrug(h.drugName) || h.drugName === 'yes' ? h.medicationKey : h.drugName;
    const displayName = name === h.medicationKey
      ? medicineClassLabel(name) ?? MEDICATION_NAMES[name]
      : name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ');
    // The form's 'pcsk9i' 140 mg is a default dose nobody entered.
    const legacyFormDose = h.medicationKey === 'pcsk9i' && h.drugName === 'pcsk9i' && h.doseValue === 140 && h.doseUnit === 'mg';
    const hasDose = !legacyFormDose && Number.isFinite(h.doseValue) && (h.doseValue as number) > 0 && typeof h.doseUnit === 'string' && h.doseUnit !== '';
    const dose = h.changeType !== 'stopped' && hasDose ? ` ${h.doseValue}${h.doseUnit}` : '';
    const ann = { id: h.id, date, label: `${action} ${displayName}${dose}` };
    for (const metric of metrics) (map[metric] ??= []).push(ann);
  }
  return map;
}
