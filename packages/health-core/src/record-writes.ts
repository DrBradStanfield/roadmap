/**
 * The record profile's writes (US-77 AC1): a plain medicine save and an
 * answer-only screening save. Each writes the field it is given through the
 * shared writers in state-edits.ts and nothing else: no escalation answer is
 * reset (medication-form.ts does that for the full form) and no later
 * screening answer is cleared (input-form.ts's screeningWrites does that for
 * the full form). Every other field of the record comes out as it went in;
 * record-writes.preservation.test.ts checks it.
 */
import type { RoadmapFile } from './roadmap-file';
import { chainKeys, ruleOf, type ScreeningId } from './screening-rules';
import { setScreening, upsertMedication, type MedicationSave, type StateEditResult } from './state-edits';
import { ESCALATION_KEY_OF, isEscalationKey, MEDICATION_KEYS } from './upsert-schemas';

/** The drugs the record form lists: every medication key but the escalation answers. */
export type RecordDrugKey = Exclude<(typeof MEDICATION_KEYS)[number], (typeof ESCALATION_KEY_OF)[keyof typeof ESCALATION_KEY_OF]>;
export const RECORD_DRUG_KEYS = MEDICATION_KEYS.filter((k): k is RecordDrugKey => !isEscalationKey(k));

/** Save one drug's row. An escalation key, which only an untyped caller can pass, writes nothing. */
export function saveRecordMedication(file: RoadmapFile, save: MedicationSave & { medicationKey: RecordDrugKey }, now: string): StateEditResult {
  if (isEscalationKey(save.medicationKey)) return { file, changeType: null };
  return upsertMedication(file, save, now);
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
