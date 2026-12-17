/**
 * Applying a chat reply's proposed edits: the medication change and its Undo,
 * the unsaved profile fields, and the received edits read again from the
 * network. Split out of chat-edits.ts (pure move).
 */
import { sexLabel } from './input-form';
import * as z from './zod';
import { type UnitSystem } from './units';
import { formatHeightDisplay } from './units-display';
import { MEDICATION_KEYS } from './validation';
import { isCalendarDay } from './measurement-history';
import { FIELD_TO_METRIC } from './mappings';
import { asTyped } from './typed-number';
import { EDITABLE_FIELDS, type EditableField, type ProposedEdit, type ProposedProfileEdit } from './chat-edits';

// ---------------------------------------------------------------------------
// Applying a reply's edits: the rules the web widget and the iPhone engine share
// ---------------------------------------------------------------------------

export { chatMedicationChange, chatUndoDecision, chatUndoWritten, type ChatMedicationRow } from './medication-change';

/** A later answer replaces only the fields it states. */
export function statedProfile(edits: readonly ProposedEdit[]): ProposedProfileEdit | null {
  const profiles = edits.filter((e): e is ProposedProfileEdit => e.kind === 'profile');
  return profiles.length ? profiles.reduce((a, e) => ({ kind: 'profile', sex: e.sex ?? a.sex, heightCm: e.heightCm ?? a.heightCm })) : null;
}

type ProfileRow = { field: 'sex' | 'heightCm'; value: string; replaces: string | null };

/** Both banners show sex before height. Each client adds its own labels (US-67 AC7). */
export function chatProfileRows(pending: ProposedProfileEdit, saved: Partial<Omit<ProposedProfileEdit, 'kind'>>, units: UnitSystem): ProfileRow[] {
  const rows: ProfileRow[] = [];
  if (pending.sex) rows.push({ field: 'sex', value: sexLabel(pending.sex), replaces: saved.sex ? sexLabel(saved.sex) : null });
  if (pending.heightCm !== null) rows.push({
    field: 'heightCm', value: formatHeightDisplay(pending.heightCm, units),
    replaces: saved.heightCm == null ? null : formatHeightDisplay(saved.heightCm, units),
  });
  return rows;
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
