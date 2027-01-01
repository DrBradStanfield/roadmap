import { ThisPhone } from './place';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import {
  MEDICATION_ANSWERS,
  type ProposedEdit, type ProposedFieldEdit, type ProposedMedicationEdit,
} from '../../packages/health-core/src/chat-edits';
import { chatMedicationChange, chatProfileRows, chatUndoDecision, chatUndoWritten, readProposedEdits, statedProfile, unsavedProfile, type ChatMedicationRow } from '../../packages/health-core/src/chat-edits-apply';
import { RECORD_CHANGED_SINCE_ASKED } from '../../packages/health-core/src/erase';
import { ISO_DATE } from '../../packages/health-core/src/measurement-history';
import { FIELD_TO_METRIC, METRIC_LABELS } from '../../packages/health-core/src/mappings';
import { latestDayOnEarth } from '../../packages/health-core/src/merge';
import { SHORT_MONTHS } from '../../packages/health-core/src/record-time';
import { isActive } from '../../packages/health-core/src/blood-tests';
import { appendMeasurement, correctValue, findActiveInSlot, measurementValueFault, resolveRecordedAt } from '../../packages/health-core/src/record-edits';
import { updateProfile } from '../../packages/health-core/src/profile-edits';
import { upsertMedication } from '../../packages/health-core/src/state-edits';
import { MEDICATION_NAMES } from '../../packages/health-core/src/medication-annotations';
import { PRESSURE_ORDER } from '../../packages/health-core/src/validation';
import { medicationSchema } from '../../packages/health-core/src/upsert-schemas';
import { toCanonicalValue, type MetricType } from '../../packages/health-core/src/units';
import { getDisplayLabel } from '../../packages/health-core/src/units-display';
import { cellLabel, cellText, limitCellText } from '../../packages/health-core/src/cell-unit';
import { sameAsTyped } from '../../packages/health-core/src/typed-number';
import { restatesHeld } from '../../packages/health-core/src/cell-input';
import { applyPressure } from './blood-pressure';
import { cellUnitFor, unitsOf, type UnitChoices } from '../../packages/health-core/src/record-display-units';
import { isReadableRow, readableView } from '../../packages/health-core/src/readable-rows';
import { chatRefusalLines, partRefusal, refuseUnreadableEdits } from '../../packages/health-core/src/chat-edit-refusals';
import type { ChatEdit, RefusalReason } from './contract';

export type { ChatEdit } from './contract';

export interface ChatLine { text: string }
export interface ChatReviewLine { text: string; replaces: string | null }

export interface ChatEditsPreview {
  /** A refusal saves nothing. With lines and null undo, saving would replace an unreadable row.
   * One Undo covers the whole reply and could not restore that row. */
  medications: { lines: ChatLine[]; undo: ChatEdit | null; refusal: string | null } | null;
  /** Pass seen back unchanged on Save to detect concurrent edits. */
  review: { lines: ChatReviewLine[]; refusal: string | null; seen: Seen } | null;
}

/** Per line, in order: key and held value (row id, pair ids, profile value, or null). */
type Seen = Array<[string, unknown]>;

type Outcome = { ok: true; file: RoadmapFile } | { ok: false; reason: RefusalReason; message: string };

const UNREADABLE = 'The chat\'s suggestion could not be read, so nothing was saved.';
const NOTHING_SAVED = 'Nothing was saved.';
const STALE = `Your record changed on another device while this was shown. ${NOTHING_SAVED}`;
const UNREADABLE_HELD = 'a value this app cannot read';
const NOT_PREPARED = `This could not be prepared. ${NOTHING_SAVED}`;

function guarded<T>(work: () => T, failed: T): T {
  try {
    return work();
  } catch {
    return failed;
  }
}

// The server’s proposed edits are network input. Validate them again on Save.
// A preview writes nothing. A failure in one part refuses that part alone.
export function chatEditsPreview(file: RoadmapFile, rawEdits: unknown, now: string, today: string, choices: UnitChoices = {}): ChatEditsPreview {
  const { edits, refusals } = refuseUnreadableEdits(readProposedEdits(rawEdits));
  const refused = chatRefusalLines(refusals);
  const meds = guarded(() => medicationPart(file, edits, refused.medications, now), { ok: false as const, message: NOT_PREPARED });
  const review = guarded(() => reviewPart(file, edits, refused.review, today, now, choices), { file, lines: [], seen: [], refusal: NOT_PREPARED });
  return {
    medications: !meds.ok
      ? { lines: [], undo: null, refusal: meds.message }
      : meds.lines.length > 0 ? { lines: meds.lines, undo: meds.undo && { kind: 'chatUndo', medications: meds.undo, written: chatUndoWritten(meds.edits) }, refusal: null } : null,
    review: review.lines.length > 0 || review.refusal ? { lines: review.lines, refusal: review.refusal, seen: review.seen } : null,
  };
}

export function applyChatEdit(file: RoadmapFile, edit: ChatEdit, now: string, choices: UnitChoices = {}): Outcome {
  if (edit.kind === 'chatUndo') return undoMedications(file, edit.medications, edit.written, now);
  const read = readProposedEdits(edit.edits);
  if (edit.part === 'medications') {
    const meds = guarded(() => medicationPart(file, read.edits, partRefusal(read.invalid, 'medications'), now), { ok: false as const, message: NOT_PREPARED });
    return meds.ok ? { ok: true, file: meds.file } : { ok: false, reason: 'invalid-value', message: meds.message };
  }
  if (edit.part !== 'review') return { ok: false, reason: 'invalid-value', message: UNREADABLE };
  const review = guarded(() => reviewPart(file, read.edits, partRefusal(read.invalid, 'review'), edit.today, now, choices), { file, lines: [], seen: [], refusal: NOT_PREPARED });
  if (edit.seen !== undefined && JSON.stringify(edit.seen) !== JSON.stringify(review.seen)) {
    return { ok: false, reason: 'record-changed', message: STALE };
  }
  return review.refusal ? { ok: false, reason: 'chat-refused', message: review.refusal } : { ok: true, file: review.file };
}

function medicationPart(file: RoadmapFile, edits: ProposedEdit[], refusal: string | null, now: string):
  { ok: true; file: RoadmapFile; lines: ChatLine[]; undo: ChatMedicationRow[] | null; edits: ProposedMedicationEdit[] } | { ok: false; message: string } {
  if (refusal) return { ok: false, message: refusal };
  const meds = edits.filter((e): e is ProposedMedicationEdit => e.kind === 'medication');
  const stated = new Set(meds.map((e) => e.medicationKey));
  const saved = readableView(file).file.medications;
  const unreadable = (key: string) => file.medications.some((m) => m.medicationKey === key && !isReadableRow('medications', m));
  let next = file;
  const lines: ChatLine[] = [];
  const undo: ChatMedicationRow[] = [];
  let undoable = true;
  for (const edit of meds) {
    const held = next.medications.find((m) => m.medicationKey === edit.medicationKey);
    if (held && held.drugName === edit.drugName && held.doseValue === edit.doseValue && held.doseUnit === edit.doseUnit) continue;
    const change = chatMedicationChange(edit, saved, stated);
    const reset = change.reset;
    // Check the raw record so even an unreadable escalation answer is reset.
    if (reset && file.medications.some((m) => m.medicationKey === reset && m.drugName !== 'not_yet')) {
      if (unreadable(reset)) undoable = false;
      next = upsertMedication(next, { medicationKey: reset, drugName: 'not_yet', doseValue: null, doseUnit: null }, now).file;
    }
    if (unreadable(edit.medicationKey)) undoable = false;
    next = upsertMedication(next, { medicationKey: edit.medicationKey, drugName: edit.drugName, doseValue: edit.doseValue, doseUnit: edit.doseUnit }, now).file;
    // Undo must restore the rows last edit first.
    undo.unshift(...change.undo);
    lines.push({ text: medicationLine(edit) });
  }
  return { ok: true, file: next, lines, undo: undoable ? undo : null, edits: meds };
}

// Refuse Undo if any row the reply named has changed.
function undoMedications(file: RoadmapFile, rows: ChatMedicationRow[], written: ChatMedicationRow[] | undefined, now: string): Outcome {
  if (chatUndoDecision(written, file.medications) === 'refuse') return { ok: false, reason: 'record-changed', message: RECORD_CHANGED_SINCE_ASKED };
  let next = file;
  for (const row of rows) {
    const checked = medicationSchema.safeParse(row);
    if (!checked.success) return { ok: false, reason: 'invalid-value', message: 'This undo could not be read, so nothing changed.' };
    const { medicationKey, drugName, doseValue = null, doseUnit = null } = checked.data;
    next = upsertMedication(next, { medicationKey, drugName, doseValue, doseUnit }, now).file;
  }
  return { ok: true, file: next };
}

function medicationLine(edit: ProposedMedicationEdit): string {
  const own = MEDICATION_ANSWERS[edit.medicationKey].find((o) => o.value === edit.drugName)?.label;
  const drug = own ?? edit.drugName.charAt(0).toUpperCase() + edit.drugName.slice(1).replace(/_/g, ' ');
  const dose = edit.doseValue !== null ? ` ${edit.doseValue}${edit.doseUnit ? ` ${edit.doseUnit}` : ''}` : '';
  return `${MEDICATION_NAMES[edit.medicationKey] ?? edit.medicationKey}: ${drug}${dose}`;
}

const BP_FIELDS = new Set(['systolicBp', 'diastolicBp']);

// Save values and profile together, all or none. Review lines use the phone’s units.
// Writes and seen use the raw record. Never show unreadable values in the banner.
function reviewPart(file: RoadmapFile, edits: ProposedEdit[], refusal: string | null, today: string, now: string, choices: UnitChoices):
  { file: RoadmapFile; lines: ChatReviewLine[]; refusal: string | null; seen: Seen } {
  const lines: ChatReviewLine[] = [];
  const seen: Seen = [];
  const refuse = (message: string) => ({ file, lines, seen, refusal: `${message} ${NOTHING_SAVED}` });
  if (refusal) return { file, lines, seen, refusal };
  const fields = edits.filter((e): e is ProposedFieldEdit => e.kind === 'field');
  const stated = statedProfile(edits);
  if (fields.length === 0 && !stated) return { file, lines, seen, refusal: null };
  if (!isRealDay(today) || today > latestDayOnEarth(now)) return refuse(`${ThisPhone()}'s date could not be read.`);

  const values = new Map<string, { metric: MetricType; day: string; valueSI: number; edit: ProposedFieldEdit }>();
  const pressures = new Map<string, { systolic?: number; diastolic?: number }>();
  // Later values for the same metric and day win but keep the first one’s place.
  const order: string[] = [];
  for (const edit of fields) {
    const metric = FIELD_TO_METRIC[edit.field] as MetricType;
    const label = METRIC_LABELS[metric] ?? metric;
    const day = edit.date ?? today;
    const resolved = resolveRecordedAt(day, { now, latestDay: today });
    if (typeof resolved !== 'string') {
      return refuse(resolved.reason === 'future-date' ? `${label}: ${dayText(day, today)} has not happened yet.` : `${label}: ${day} is not a real date.`);
    }
    const valueSI = toCanonicalValue(metric, edit.displayValue, edit.unitSystem);
    if (measurementValueFault(metric, valueSI)) {
      return refuse(`${label} ${edit.displayValue} ${getDisplayLabel(metric, edit.unitSystem)} is outside what the record accepts.`);
    }
    const key = BP_FIELDS.has(edit.field) ? `bp:${resolved}` : `${metric}:${resolved}`;
    if (!order.includes(key)) order.push(key);
    if (BP_FIELDS.has(edit.field)) {
      const pair = pressures.get(key) ?? {};
      pair[edit.field === 'systolicBp' ? 'systolic' : 'diastolic'] = valueSI;
      pressures.set(key, pair);
    } else {
      values.set(key, { metric, day: resolved, valueSI, edit });
    }
  }

  const view = readableView(file).file;
  // A blood test may be in either array.
  const readable = new Map([...view.measurements, ...view.labValues].map((row) => [row.id, row]));
  const shownRow = (row: { id: string } | undefined) => row && readable.get(row.id);
  let next = file;
  for (const key of order) {
    const pair = pressures.get(key);
    if (pair) {
      const day = key.slice(3);
      if (pair.systolic === undefined || pair.diastolic === undefined) {
        return refuse('A blood pressure needs both numbers from the same day.');
      }
      const held = (['systolic_bp', 'diastolic_bp'] as const).map((metric) => findActiveInSlot(file, 'measurement', metric, day));
      const [sys, dia] = held.map(shownRow);
      const hidden = held.some((row) => row && !shownRow(row));
      // Keep the stored half when the reply restates its rounded display value.
      const [systolic, diastolic] = [sys && sameAsTyped('systolic_bp', sys.value, pair.systolic) ? sys.value : pair.systolic,
        dia && sameAsTyped('diastolic_bp', dia.value, pair.diastolic) ? dia.value : pair.diastolic];
      if (!hidden && systolic === sys?.value && diastolic === dia?.value) continue;
      const result = applyPressure(next, {
        kind: 'bloodPressure', systolic, diastolic, day,
        replace: true, seenIds: held.flatMap((row) => (row ? [row.id] : [])),
      }, now);
      if (!result.ok) return refuse(result.message === PRESSURE_ORDER ? PRESSURE_ORDER : `Blood pressure on ${dayText(day, today)} could not be saved.`);
      next = result.file;
      // Correct any unreadable half that applyPressure left unchanged so the saved record matches the banner.
      for (const [index, row] of held.entries()) {
        if (!row || shownRow(row)) continue;
        const stored = next.measurements.find((m) => m.id === row.id);
        if (!stored || !isActive(stored)) continue;
        const fixed = correctValue(next, { id: row.id, newValue: index === 0 ? pair.systolic : pair.diastolic, now });
        if (!fixed.ok) return refuse(`Blood pressure on ${dayText(day, today)} could not be saved.`);
        next = fixed.file;
      }
      const half = (metric: MetricType, row: typeof sys) => row ? limitCellText(metric, row.value, 'si', row.comparator) : '–';
      const was = hidden ? UNREADABLE_HELD : held.some(Boolean) ? `${half('systolic_bp', sys)}/${half('diastolic_bp', dia)} mmHg` : null;
      lines.push({ text: `Blood pressure ${Math.round(pair.systolic)}/${Math.round(pair.diastolic)} mmHg ${dayText(day, today)}`, replaces: was });
      seen.push([key, held.map((row) => row?.id ?? null)]);
      continue;
    }
    const { metric, day, valueSI, edit } = values.get(key)!;
    const shown = cellUnitFor(view, metric, choices);
    const label = METRIC_LABELS[metric] ?? metric;
    const held = findActiveInSlot(file, 'measurement', metric, day);
    const was = shownRow(held);
    if (was && restatesHeld(metric, valueSI, edit.unitSystem, was.value)) continue;
    const result = held
      ? correctValue(next, { id: held.id, newValue: valueSI, now })
      : appendMeasurement(next, { metricType: metric, value: valueSI, recordedAt: day, now, latestDay: today });
    if (!result.ok) return refuse(`${label} on ${dayText(day, today)} could not be saved.`);
    next = result.file;
    const unit = cellLabel(metric, shown);
    lines.push({
      text: `${label} ${cellText(metric, valueSI, shown)} ${unit} ${dayText(day, today)}`,
      replaces: was ? `${limitCellText(metric, was.value, shown, was.comparator)} ${unit}` : held ? UNREADABLE_HELD : null,
    });
    seen.push([key, held?.id ?? null]);
  }

  if (stated) {
    const system = unitsOf(view);
    const pending = unsavedProfile(stated, view.profile, system);
    if (pending) {
      const outcome = updateProfile(next, { ...(pending.sex ? { sex: pending.sex } : null), ...(pending.heightCm !== null ? { heightCm: pending.heightCm } : null) }, now);
      if (outcome.status !== 'ok') return refuse('Your height is outside what the record accepts.');
      next = outcome.file ?? next;
      for (const { field, value, replaces } of chatProfileRows(pending, view.profile, system)) {
        const raw = file.profile[field] ?? null;
        const text = field === 'sex' ? `Sex: ${value}` : `Height ${value}`;
        lines.push({ text, replaces: replaces ?? (raw !== null ? UNREADABLE_HELD : null) });
        seen.push([`profile:${field}`, raw]);
      }
    }
  }
  return { file: next, lines, seen, refusal: null };
}

function dayText(day: string, today: string): string {
  if (day === today) return 'today';
  const [year, month, date] = day.split('-');
  return `on ${Number(date)} ${SHORT_MONTHS[Number(month) - 1] ?? month}${year === today.slice(0, 4) ? '' : ` ${year}`}`;
}

function isRealDay(day: unknown): day is string {
  if (typeof day !== 'string' || !ISO_DATE.test(day)) return false;
  return new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}
