/**
 * The record profile's writes (US-77 AC1): a plain medicine save and an
 * answer-only screening save, through the shared writers in state-edits.ts.
 * The medicine save keeps the escalation reset on a new drug or dose and none
 * of the form's step hints. The
 * screening save clears no later answer (input-form.ts's screeningWrites does
 * that for the full form). Every other field of the record comes out deeply
 * equal; record-writes.preservation.test.ts checks it.
 */
import { chatMedicationChange } from './medication-change';
import type { RoadmapFile } from './roadmap-file';
import { chainKeys, ruleOf, type ScreeningId } from './screening-rules';
import { setScreening, upsertMedication, type MedicationSave, type StateEditResult } from './state-edits';
import { ESCALATION_KEY_OF, isEscalationKey, MEDICATION_KEYS } from './upsert-schemas';

/** The drugs the record form lists: every medication key but the escalation answers. */
export type RecordDrugKey = Exclude<(typeof MEDICATION_KEYS)[number], (typeof ESCALATION_KEY_OF)[keyof typeof ESCALATION_KEY_OF]>;
export const RECORD_DRUG_KEYS = MEDICATION_KEYS.filter((k): k is RecordDrugKey => !isEscalationKey(k));

/**
 * Save one drug's row. A new drug or dose of a statin or GLP-1 first resets
 * that drug's held escalation answer to 'not_yet', by the chat edit's rule
 * (`chatMedicationChange`, applied as the iPhone engine applies it); the web
 * form resets on the same changes by its own check (medication-form.ts). The
 * answer was about the old drug. An escalation key, which only an untyped
 * caller can pass, writes nothing.
 */
export function saveRecordMedication(file: RoadmapFile, save: MedicationSave & { medicationKey: RecordDrugKey }, now: string): StateEditResult {
  if (isEscalationKey(save.medicationKey)) return { file, changeType: null };
  const { reset } = chatMedicationChange({ kind: 'medication', ...save }, file.medications, new Set());
  const held = reset !== null && file.medications.some((m) => m.medicationKey === reset && m.drugName !== 'not_yet');
  const next = held ? upsertMedication(file, { medicationKey: reset, drugName: 'not_yet', doseValue: null, doseUnit: null }, now).file : file;
  return upsertMedication(next, save, now);
}

/** Save one screening answer by its snake_case key, alone. */
export function saveRecordScreening(file: RoadmapFile, key: string, value: string, now: string): RoadmapFile {
  return setScreening(file, key, value, now);
}

/** A follow-up as the web form takes it: a date (YYYY-MM) only once booked or done. */
export type RecordFollowup = { status: 'not_organized' } | { status: 'scheduled' | 'completed'; date: string };

/**
 * Save a screening's follow-up: its status, then its date when scheduled or
 * completed, the two keys the web form writes. A stored date is left as it is
 * on 'not_organized'. A screening with no follow-up writes nothing.
 */
export function saveRecordFollowup(file: RoadmapFile, screeningId: ScreeningId, followup: RecordFollowup, now: string): RoadmapFile {
  const rule = ruleOf(screeningId);
  if (!rule.result) return file;
  const [, statusKey, dateKey] = chainKeys(rule);
  const next = setScreening(file, statusKey, followup.status, now);
  return followup.status === 'not_organized' ? next : setScreening(next, dateKey, followup.date, now);
}
