/**
 * The escalation reset rule for one medication change, shared by the chat
 * edit (both clients) and the record profile's medicine save. Moved out of
 * chat-edits-apply.ts (pure move) so a writer can take the rule without
 * chat-edits.ts and the medicine form it imports.
 */
import type { ProposedMedicationEdit } from './chat-edits';
import { ESCALATION_KEY_OF, UNANSWERED_OF } from './upsert-schemas';

/** A medication row as the chat's change and its Undo read it. */
export interface ChatMedicationRow {
  medicationKey: string;
  drugName: string;
  doseValue: number | null;
  doseUnit: string | null;
}

/**
 * One chat medication edit against the saved rows (US-06 AC12). `undo`: every
 * row the change writes, as it was before, in the order Undo writes them; a
 * key with no row goes back to its unanswered value ('none' would read as an
 * answer for a step such as ezetimibe or an escalation). `reset`: the drug's
 * escalation key when a new drug or dose resets its answer, as the form does,
 * else null. The answer is about the old drug, so it is reset unless the same
 * reply states it (`stated`: every key the reply names). The web also passes
 * `onForm`, the form's unsaved row for the key; the caller writes the reset
 * ('not_yet') when `undo` holds the saved answer, the web form holds one
 * not yet saved, or the record holds one this build cannot read (US-67 N3:
 * both clients then save the same record, with no Undo).
 */
export function chatMedicationChange(
  edit: ProposedMedicationEdit,
  saved: readonly ChatMedicationRow[],
  stated: ReadonlySet<string>,
  onForm?: { drugName: string; doseValue: number | null },
): { undo: ChatMedicationRow[]; reset: string | null } {
  const prior = saved.find(m => m.medicationKey === edit.medicationKey);
  const undo: ChatMedicationRow[] = [{
    medicationKey: edit.medicationKey,
    drugName: prior?.drugName ?? UNANSWERED_OF[edit.medicationKey],
    doseValue: prior?.doseValue ?? null,
    doseUnit: prior?.doseUnit ?? null,
  }];
  const escalationKey = (ESCALATION_KEY_OF as Partial<Record<string, string>>)[edit.medicationKey];
  const changes = (row: { drugName: string; doseValue: number | null } | undefined) =>
    !!row && (edit.drugName !== row.drugName || edit.doseValue !== row.doseValue);
  if (!escalationKey || stated.has(escalationKey) || !(changes(undo[0]) || changes(onForm))) return { undo, reset: null };
  const answer = saved.find(m => m.medicationKey === escalationKey && m.drugName !== 'not_yet');
  if (answer) undo.unshift({ medicationKey: answer.medicationKey, drugName: answer.drugName, doseValue: answer.doseValue, doseUnit: answer.doseUnit });
  return { undo, reset: escalationKey };
}
