import type { ProposedMedicationEdit } from './chat-edits';
import { ESCALATION_KEY_OF, UNANSWERED_OF } from './upsert-schemas';

export interface ChatMedicationRow {
  medicationKey: string;
  drugName: string;
  doseValue: number | null;
  doseUnit: string | null;
}

// `undo` holds prior rows in restore order. For missing rows, restore the
// unanswered value. 'none' can count as an answer.
export function chatMedicationChange(
  edit: ProposedMedicationEdit,
  saved: readonly ChatMedicationRow[],
  // Every key the reply names.
  stated: ReadonlySet<string>,
  // The form's unsaved row for this key.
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
  // Caller writes 'not_yet' when undo, the form or the record holds an escalation answer.
  // An unreadable record answer is still reset, with no Undo.
  return { undo, reset: escalationKey };
}

// Only the reply's explicit edits guard Undo. A reset answer belongs to the old dose.
export function chatUndoWritten(edits: readonly ProposedMedicationEdit[]): ChatMedicationRow[] {
  const last = new Map<string, ChatMedicationRow>();
  for (const { medicationKey, drugName, doseValue, doseUnit } of edits) {
    last.set(medicationKey, { medicationKey, drugName, doseValue, doseUnit });
  }
  return [...last.values()];
}

// One changed edit refuses the whole Undo. Omitting `written` always restores.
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
