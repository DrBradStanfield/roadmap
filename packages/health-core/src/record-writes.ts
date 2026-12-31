import { doseFrequency } from './chat-edit-dose';
import { fileScreeningRows } from './file-inputs';
import { screeningWrites } from './input-form';
import { chatMedicationChange } from './medication-change';
import type { RoadmapFile } from './roadmap-file';
import { screeningsToInputs } from './screening-inputs';
import { setScreening, upsertMedication, type MedicationSave, type StateEditResult } from './state-edits';
import { ESCALATION_KEY_OF, isEscalationKey, MEDICATION_KEYS } from './upsert-schemas';

export type RecordDrugKey = Exclude<(typeof MEDICATION_KEYS)[number], (typeof ESCALATION_KEY_OF)[keyof typeof ESCALATION_KEY_OF]>;
export const RECORD_DRUG_KEYS = MEDICATION_KEYS.filter((k): k is RecordDrugKey => !isEscalationKey(k));

// Metformin's option includes its dose. A statin or GLP-1 drug or dose change
// resets escalation to 'not_yet' regardless of targets. A unit change alone does not.
export function saveRecordMedication(file: RoadmapFile, save: MedicationSave & { medicationKey: RecordDrugKey }, now: string): StateEditResult {
  const held = file.medications.find((m) => m.medicationKey === save.medicationKey);
  const same = held && held.drugName === save.drugName &&
    ((save.medicationKey === 'metformin' && doseFrequency(held.doseUnit) !== 'multiple') || (held.doseValue === save.doseValue && held.doseUnit === save.doseUnit));
  if (same || isEscalationKey(save.medicationKey)) return { file, changeType: null };
  const { reset } = chatMedicationChange({ kind: 'medication', ...save }, file.medications, new Set());
  const answered = reset !== null && file.medications.some((m) => m.medicationKey === reset && m.drugName !== 'not_yet');
  const next = answered ? upsertMedication(file, { medicationKey: reset, drugName: 'not_yet', doseValue: null, doseUnit: null }, now).file : file;
  return upsertMedication(next, save, now);
}

// A save can clear other screening answers. Save follow-up status first, then its date.
export function saveRecordScreening(file: RoadmapFile, key: string, value: string, now: string, stamp?: Parameters<typeof setScreening>[4]): RoadmapFile {
  const answers = screeningsToInputs(fileScreeningRows(file.screenings, file.screeningHistory), new Date(now));
  return screeningWrites(answers, key, value).reduce((next, [k, v]) => setScreening(next, k, v, now, stamp), file);
}
