/**
 * The record profile's writes (US-77 AC1), through the shared writers in
 * state-edits.ts: a medicine save with none of the form's step hints, and a
 * screening save with the full form's own rules. Each changes only the field
 * it writes and the fields those rules reset or clear with it;
 * record-writes.preservation.test.ts checks that every other field comes out
 * deeply equal.
 */
import { fileScreeningRows } from './file-inputs';
import { screeningWrites } from './input-form';
import { chatMedicationChange } from './medication-change';
import type { RoadmapFile } from './roadmap-file';
import { screeningsToInputs } from './screening-inputs';
import { setScreening, upsertMedication, type MedicationSave, type StateEditResult } from './state-edits';
import { ESCALATION_KEY_OF, isEscalationKey, MEDICATION_KEYS } from './upsert-schemas';

/** The drugs the record form lists: every medication key but the escalation answers. */
export type RecordDrugKey = Exclude<(typeof MEDICATION_KEYS)[number], (typeof ESCALATION_KEY_OF)[keyof typeof ESCALATION_KEY_OF]>;
export const RECORD_DRUG_KEYS = MEDICATION_KEYS.filter((k): k is RecordDrugKey => !isEscalationKey(k));

/**
 * Metformin's option includes its dose, so the option alone determines a match.
 * For other medicines, a save that matches the held row (drug, dose and unit)
 * writes nothing, as the iPhone's chat edit skips one; a unit change alone is
 * written but resets no answer, as the reset reads drug and dose. A new drug or dose of a
 * statin or GLP-1 first resets that drug's held escalation answer to
 * 'not_yet', by the chat edit's rule (`chatMedicationChange`); the web form
 * resets it only in cascade mode (medication-form.ts). An escalation key,
 * which only an untyped caller can pass, writes nothing.
 */
export function saveRecordMedication(file: RoadmapFile, save: MedicationSave & { medicationKey: RecordDrugKey }, now: string): StateEditResult {
  const held = file.medications.find((m) => m.medicationKey === save.medicationKey);
  const same = held && held.drugName === save.drugName &&
    (save.medicationKey === 'metformin' || (held.doseValue === save.doseValue && held.doseUnit === save.doseUnit));
  if (same || isEscalationKey(save.medicationKey)) return { file, changeType: null };
  const { reset } = chatMedicationChange({ kind: 'medication', ...save }, file.medications, new Set());
  const answered = reset !== null && file.medications.some((m) => m.medicationKey === reset && m.drugName !== 'not_yet');
  const next = answered ? upsertMedication(file, { medicationKey: reset, drugName: 'not_yet', doseValue: null, doseUnit: null }, now).file : file;
  return upsertMedication(next, save, now);
}

/**
 * Save one screening answer as the full form does: the answer, then each
 * clear its rules imply (`screeningWrites`, with the colorectal reopen and the
 * follow-up interval), read against the record's answers as the plan reads
 * them. A follow-up is its status, then its date: two saves.
 */
export function saveRecordScreening(file: RoadmapFile, key: string, value: string, now: string): RoadmapFile {
  const answers = screeningsToInputs(fileScreeningRows(file.screenings), new Date(now));
  return screeningWrites(answers, key, value).reduce((next, [k, v]) => setScreening(next, k, v, now), file);
}
