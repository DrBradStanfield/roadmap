// One edit, guarded, on any target (I-1; I-2 step 4): the checks every write the app asks for
// passes, in one place, whichever record it lands on: the cloud session (cloud.ts) or the phone's
// file (phone-edit.ts), held to one refusal table (phone-edit.test.ts). Only the target knows how
// to recognise an erase and accept a write. The caller applies the edit or moves the test:
// a target adds guards, never row logic.
import { isCoreRow } from '../../packages/health-core/src/blood-tests';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { applyEdit, type Edit, type EditOutcome } from './my-data';
import { readUnitChoices } from './unit-choices';
import { lpaUnitOf, unitsOf } from '../../packages/health-core/src/record-display-units';

export type Refusal = Extract<EditOutcome, { ok: false }>;

export function refuse(reason: Refusal['reason'], message: string): Refusal {
  return { ok: false, reason, message };
}

/** What the screen showed when the edit began: the record's units, Lp(a)'s unit when the sheet
 *  showed one, and the per-test units as JSON (UnitChoices, US-25 AC17e). */
export interface Shown {
  units: string;
  lpaUnit?: string;
  choicesJson?: string;
}

/** Where a guarded edit lands. */
export interface EditTarget {
  /** The record as the target holds it now. */
  readonly file: RoadmapFile;
  /** The phone and cloud sheets describe a unit change differently. */
  unitsChanged?: 'while this was open';
  /** The refusal when this is no longer the record the screen showed (an erase since), else null. */
  stale(): Refusal | null;
  /** Takes `next`; the refusal when it cannot, and then nothing changed. */
  commit(next: RoadmapFile): Refusal | null;
  /** What an accepted edit's answer carries beside `ok`: the record as now held, and its erase. */
  answer(): { record: string; erase?: string };
}

/** Only edits whose number is read in the user's units can be misread after a
 *  unit change: a value, a correction, a height. */
function dependsOnUnits(edit: Edit, file: RoadmapFile): boolean {
  // A lab value's correction is in the unit its row is stored in, whatever the record's units (review R7);
  // a core blood test's is read in the record's units, like a vital's, though it is a lab row (US-66 AC6).
  if (edit.kind === 'correct') {
    return file.measurements.some((row) => row.id === edit.id) || file.labValues.some((row) => row.id === edit.id && isCoreRow(row));
  }
  return edit.kind === 'add' || (edit.kind === 'profile' && edit.height !== undefined);
}

/** A value or correction of Lp(a), read in Lp(a)'s own unit, which the record holds (US-05 AC2). */
function dependsOnLpaUnit(edit: Edit, file: RoadmapFile): boolean {
  if (edit.kind === 'add') return edit.metric === 'lpa';
  // Lp(a) is a core lab row (US-66 AC9).
  return edit.kind === 'correct' && file.labValues.some((row) => row.id === edit.id && isCoreRow(row) && row.metricName === 'lpa');
}

/** `edit` on `target`, read in the units the screen showed, or the first guard that refuses it. */
export function guardedEdit(target: EditTarget, edit: Edit, shown: Shown, nowIso: string) {
  const file = target.file;
  const stale = editGuard(target, shown, edit);
  if (stale) return stale;
  // Read in the per-test units the sheet showed (AC17e), as the phone's own file is.
  const outcome = applyEdit(file, edit, nowIso, readUnitChoices(shown.choicesJson));
  if (!outcome.ok) return outcome;
  const saved = commitEdit(target, outcome.file);
  if (!saved.ok) return saved;
  const { file: _edited, ok: _ok, ...extra } = outcome;
  return { ...saved, ...extra };
}

/** An unchanged batch needs neither a write nor a pending marker. */
export function commitEdit(target: EditTarget, next: RoadmapFile) {
  if (next !== target.file) {
    const refusal = target.commit(next);
    if (refusal) return refusal;
  }
  return { ok: true as const, ...target.answer() };
}

/** The move shows the entire draw, so both displayed units must still agree. */
export function editGuard(target: EditTarget, shown: Shown, edit: Edit | 'move') {
  const file = target.file;
  const where = target.unitsChanged ?? 'on another device';
  // A number is read in the units the screen showed. If another device has
  // changed the units since, the same number would be stored in the wrong ones.
  if ((edit === 'move' || dependsOnUnits(edit, file)) && shown.units !== unitsOf(file)) {
    return refuse('units-changed', `Your units changed ${where}, so this was not saved. Close this and enter the value again.`);
  }
  // Lp(a)'s unit is the record's too (US-05 AC2): a number typed in the old one is never
  // saved in the new one.
  if (shown.lpaUnit !== undefined && (edit === 'move' || dependsOnLpaUnit(edit, file)) && shown.lpaUnit !== lpaUnitOf(file)) {
    return refuse('units-changed', `Your Lp(a) unit changed ${where}, so this was not saved. Close this and enter the value again.`);
  }
  return target.stale();
}
