import { UNDATED_PREVIOUS, type UnifiedExtractionResult } from './lab-extraction';
import { offeredValues, valueAt } from './import-review';
import { shownValue, typedCommit } from './cell-input';
import { finerSides, shownSide, type ConflictSide } from './conflict-text';
import { isCellMetric, type CellUnit } from './cell-unit';
import { validDay } from './record-edits';

/** A null date removes it. Omitted fields keep prior choices.
 *  screening is the letter’s screening tick on the web. Absent means default on a new letter.
 *  result is the answer to the result question beside that tick. */
export interface DocumentFix { title?: string; kind?: string; date?: string | null; screening?: boolean; result?: string }

/** Missing tick entries count as ticked. Replace holds the row id to correct by ref.
 *  Edits save as lab_import_edited. Core values are in SI, labs in their own unit. */
export interface FileChoices {
  ticks: Record<string, boolean>;
  testDay: string | null;
  /** Day picked for the undated previous column. */
  previousDay: string | null;
  replace: Record<string, string>;
  edits: Record<string, number>;
  document: DocumentFix;
  /** Keyed by printed day. An incomplete or future pick makes the report wait. */
  columnDays?: Record<string, string>;
  /** Held text blocks Save while the row is ticked. Fix it, empty the input or clear the tick. */
  typed?: Record<string, TypedText>;
  /** Unit each core edit was typed in, by ref. A plain edit drops it. */
  editUnits?: Record<string, CellUnit>;
}
/** The unit the text was typed in, null for a lab. */
export interface TypedText { text: string; unit: CellUnit | null }
export type ChoiceChange =
  | { tick: string; on: boolean }
  | { testDay: string | null }
  | { previousDay: string | null }
  | { replace: string; correctsId: string | null }
  | { edit: string; value: number | null }
  | { document: DocumentFix }
  | { columnDay: string; day: string | null }
  /** Pass the saved conflict side so finer text reads as shown. */
  | { typed: string; text: string; unit: CellUnit | null; saved?: ConflictSide | null };

export const NO_CHOICES: FileChoices = { ticks: {}, testDay: null, previousDay: null, replace: {}, edits: {}, document: {} };

/** Null means removed. Undefined means refused. */
export function documentDate(date: string | null, now: string): string | null | undefined {
  return date === null ? null : validDay(date, { now }) ?? undefined;
}

const without = <T,>(r: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(r).filter(([k]) => k !== key));

function editUnit(c: FileChoices, ref: string, unit: CellUnit | null): FileChoices {
  const { editUnits: _, ...rest } = c;
  const units = { ...without(c.editUnits ?? {}, ref), ...(unit ? { [ref]: unit } : {}) };
  return Object.keys(units).length ? { ...rest, editUnits: units } : rest;
}

function unheld(c: FileChoices, ref: string): FileChoices {
  if (!c.typed?.[ref]) return c;
  const { typed: _, ...rest } = c;
  const typed = without(c.typed, ref);
  return Object.keys(typed).length ? { ...rest, typed } : rest;
}

/** Losing Replace must preserve held text and edits. Use `choose` for the person’s own clear. */
export const untick = (c: FileChoices, ref: string): FileChoices => ({ ...c, ticks: { ...c.ticks, [ref]: false }, replace: without(c.replace, ref) });

const unknownCore = (x: Pick<UnifiedExtractionResult, 'values' | 'additionalValues'>, ref: string) => {
  const at = valueAt(x, ref);
  return at?.kind === 'core' && !isCellMetric(at.value.metric);
};

function movedRefs(x: Pick<UnifiedExtractionResult, 'values' | 'additionalValues'>, own: string | undefined): string[] {
  return offeredValues(x).filter(({ value }) => value.recordedAt === own).map(({ ref }) => ref);
}

// A Replace must never follow its value to another day.
function moved(c: FileChoices, refs: string[], before: string | null, after: string | null, now: string): Record<string, string> {
  if (validDay(before ?? undefined, { now }) === validDay(after ?? undefined, { now })) return c.replace;
  return Object.fromEntries(Object.entries(c.replace).filter(([ref]) => !refs.includes(ref)));
}

/** Pass the file’s own extraction to identify moved values. Null means the change was refused. */
export function choose(c: FileChoices, change: ChoiceChange, now: string, extraction: Pick<UnifiedExtractionResult, 'values' | 'additionalValues' | 'reportDate'> & Partial<Pick<UnifiedExtractionResult, 'classification'>>): FileChoices | null {
  if ('tick' in change) return change.on ? { ...c, ticks: { ...c.ticks, [change.tick]: true } } : unheld(untick(c, change.tick), change.tick);
  if ('testDay' in change) {
    const report = extraction.reportDate ?? null;
    return { ...c, testDay: change.testDay, replace: moved(c, movedRefs(extraction, undefined), c.testDay ?? report, change.testDay ?? report, now) };
  }
  if ('previousDay' in change) return { ...c, previousDay: change.previousDay, replace: moved(c, movedRefs(extraction, UNDATED_PREVIOUS), c.previousDay, change.previousDay, now) };
  if ('replace' in change) {
    if (change.correctsId === null) return { ...c, replace: without(c.replace, change.replace) };
    return { ...c, replace: { ...c.replace, [change.replace]: change.correctsId }, ticks: { ...c.ticks, [change.replace]: true } };
  }
  if ('columnDay' in change) {
    const refs = validDay(change.columnDay, { now }) ? movedRefs(extraction, change.columnDay) : [];
    if (!refs.length) return null;
    const { day } = change;
    const columnDays = day === null ? without(c.columnDays ?? {}, change.columnDay) : { ...c.columnDays, [change.columnDay]: day };
    return { ...c, columnDays, replace: moved(c, refs, c.columnDays?.[change.columnDay] ?? change.columnDay, day ?? change.columnDay, now) };
  }
  if (('edit' in change || 'typed' in change) && unknownCore(extraction, 'edit' in change ? change.edit : change.typed)) return null;
  if ('edit' in change) return { ...editUnit(unheld(c, change.edit), change.edit, null), edits: change.value === null || !Number.isFinite(change.value) ? without(c.edits, change.edit) : { ...c.edits, [change.edit]: change.value } };
  if ('typed' in change) {
    // A letter’s values are filed with it, never saved as lab rows.
    if (extraction.classification !== 'lab_report') return null;
    if (!change.text.trim()) return unheld(untick(c, change.typed), change.typed);
    const at = valueAt(extraction, change.typed);
    const finer = at && change.saved ? finerSides(shownSide(shownValue(at, c.edits[change.typed], change.unit ?? 'si', c.editUnits?.[change.typed]), at, c.edits[change.typed]), change.saved) : null;
    const commit = at && typedCommit(change.text, at, c.edits[change.typed], change.unit, c.editUnits?.[change.typed], finer?.text);
    if (!commit) return null;
    const kept = { ...unheld(c, change.typed), ...(c.ticks[change.typed] === false ? { ticks: { ...c.ticks, [change.typed]: true } } : {}) };
    if (commit.kind === 'hold') return { ...kept, typed: { ...c.typed, [change.typed]: { text: change.text, unit: change.unit } } };
    return commit.kind === 'same' ? kept : { ...editUnit(kept, change.typed, change.unit), edits: { ...c.edits, [change.typed]: commit.value } };
  }
  const { date, ...rest } = change.document;
  if (date === undefined) return { ...c, document: { ...c.document, ...rest } };
  const day = documentDate(date, now);
  return day === undefined ? null : { ...c, document: { ...c.document, ...rest, date: day } };
}
