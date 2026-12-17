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

/**
 * The rows a reply's change leaves for each key its Undo holds (US-67 AC8): the reply's last
 * edit for the key, else the escalation answer it reset to 'not_yet'. Both clients write the
 * reset whenever Undo holds that answer, so these are the rows the record holds after the write.
 */
export function chatUndoWritten(edits: readonly ProposedMedicationEdit[], undo: readonly ChatMedicationRow[]): ChatMedicationRow[] {
  const keys = [...new Set(undo.map(m => m.medicationKey))];
  return keys.map(medicationKey => {
    const edit = [...edits].reverse().find(e => e.medicationKey === medicationKey);
    return edit
      ? { medicationKey, drugName: edit.drugName, doseValue: edit.doseValue, doseUnit: edit.doseUnit }
      : { medicationKey, drugName: 'not_yet', doseValue: null, doseUnit: null };
  });
}

/**
 * Whether the chat's Undo may put its rows back (US-67 AC8): only while every row the reply
 * wrote still holds what it wrote. A later change to any of them, by hand or from another
 * device, refuses the whole Undo, so it never writes over a newer answer. An Undo made
 * without `written` (an engine before it) restores as it always did.
 */
export function chatUndoDecision(
  written: readonly ChatMedicationRow[] | undefined,
  current: ReadonlyArray<{ medicationKey: string; drugName: string; doseValue?: number | null; doseUnit?: string | null }>,
): 'restore' | 'refuse' {
  if (!written) return 'restore';
  const holds = (row: ChatMedicationRow) => {
    const now = current.find(m => m.medicationKey === row.medicationKey);
    return !!now && now.drugName === row.drugName && (now.doseValue ?? null) === row.doseValue && (now.doseUnit ?? null) === row.doseUnit;
  };
  return written.every(holds) ? 'restore' : 'refuse';
}
