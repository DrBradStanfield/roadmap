/**
 * Applying a chat reply's proposed edits: the medication change and its Undo,
 * the unsaved profile fields, and the received edits read again from the
 * network. Split out of chat-edits.ts (pure move).
 */
import * as z from './zod';
import { type UnitSystem } from './units';
import { formatHeightDisplay } from './units-display';
import { ESCALATION_KEY_OF, MEDICATION_KEYS, UNANSWERED_OF } from './validation';
import { isCalendarDay } from './measurement-history';
import { FIELD_TO_METRIC } from './mappings';
import { asTyped } from './typed-number';
import { EDITABLE_FIELDS, type EditableField, type ProposedEdit, type ProposedMedicationEdit, type ProposedProfileEdit } from './chat-edits';

// ---------------------------------------------------------------------------
// Applying a reply's edits: the rules the web widget and the iPhone engine share
// ---------------------------------------------------------------------------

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

/** The fields of a profile proposal the profile does not already hold, as the
 *  user sees them in `units`; null when none, so no banner (US-16 AC2). */
export function unsavedProfile(
  p: ProposedProfileEdit,
  saved: { sex?: string | null; heightCm?: number | null },
  units: UnitSystem,
): ProposedProfileEdit | null {
  const sex = p.sex !== saved.sex ? p.sex : null;
  const heightCm = p.heightCm !== null && (saved.heightCm == null
    || formatHeightDisplay(saved.heightCm, units) !== formatHeightDisplay(p.heightCm, units)) ? p.heightCm : null;
  return sex || heightCm !== null ? { kind: 'profile', sex, heightCm } : null;
}

const receivedEdit = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('field'),
    field: z.enum(EDITABLE_FIELDS as unknown as [EditableField, ...EditableField[]]),
    displayValue: z.number(),
    unitSystem: z.enum(['si', 'conventional']),
    date: z.nullable(z.string().check(z.refine(isCalendarDay))),
  }),
  z.object({
    kind: z.literal('medication'),
    medicationKey: z.enum(MEDICATION_KEYS),
    drugName: z.string().check(z.minLength(1), z.maxLength(64)),
    doseValue: z.nullable(z.number().check(z.positive())),
    doseUnit: z.nullable(z.string().check(z.maxLength(16))),
  }),
  z.object({
    kind: z.literal('profile'),
    sex: z.nullable(z.enum(['male', 'female'])),
    heightCm: z.nullable(z.number()),
  }).check(z.refine(p => p.sex !== null || p.heightCm !== null)),
]);
const KINDS: readonly string[] = ['field', 'medication', 'profile'];

/**
 * A reply's `proposedEdits` as a client receives them, read again (US-67 AC2):
 * from the network, so untrusted. An entry of a kind this build does not know
 * is left out (a newer server's); an entry of a known kind that is not its
 * shape, or a list that is not one, is `invalid` and the caller refuses.
 */
export function readProposedEdits(raw: unknown): { edits: ProposedEdit[]; invalid: Array<ProposedEdit['kind'] | 'list'> } {
  if (!Array.isArray(raw)) return { edits: [], invalid: ['list'] };
  const edits: ProposedEdit[] = [];
  const invalid: Array<ProposedEdit['kind']> = [];
  for (const entry of raw) {
    const kind = entry && typeof entry === 'object' ? (entry as { kind?: unknown }).kind : undefined;
    if (typeof kind !== 'string' || !KINDS.includes(kind)) continue;
    const parsed = receivedEdit.safeParse(entry);
    if (!parsed.success) { invalid.push(kind as ProposedEdit['kind']); continue; }
    // A stated value as its box would hold it: a blood pressure half as the whole mmHg, so the web's cell and the
    // iPhone's banner show the number that is saved (US-02 AC21).
    const edit = parsed.data as ProposedEdit;
    edits.push(edit.kind === 'field' ? { ...edit, displayValue: asTyped(FIELD_TO_METRIC[edit.field], edit.displayValue) } : edit);
  }
  return { edits, invalid };
}
