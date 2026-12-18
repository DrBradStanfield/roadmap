// The add sheet's lab adds on the iPhone (US-25 AC25, US-73 AC8): `applyEdit`'s labAdd and
// labAddName, each health-core's one lab add (`addLabValue`), as the web's.
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { addLabValue } from '../../packages/health-core/src/record-edits';
import { compareReadings } from '../../packages/health-core/src/measurement-history';
import { bloodTestKeyOf, isActive, isCoreRow } from '../../packages/health-core/src/blood-tests';
import { displayLabUnit, labSlotKey, resolveLabCatalogEntry } from '../../packages/health-core/src/lab-catalog';
import { cellLabel, labRangeMessage } from '../../packages/health-core/src/cell-unit';
import type { Edit } from './contract';
import type { EditOutcome } from './my-data';
import { cellUnitFor, type UnitChoices } from '../../packages/health-core/src/record-display-units';

/**
 * A lab add (US-25 AC25): health-core's one lab add (`addLabValue`), the web's too. The series' newest
 * row names the test as it was printed; the unit is the one the sheet showed (`unit`), else the
 * series' own, so a row synced in while the sheet was open never changes what the number means.
 */
export function addSeriesValue(file: RoadmapFile, edit: Extract<Edit, { kind: 'labAdd' }>, now: string): EditOutcome {
  const rows = file.labValues.filter((row) => !isCoreRow(row) && labSlotKey(row.metricName) === edit.series);
  const named = rows.filter(isActive).sort(compareReadings).at(-1);
  if (!named) return { ok: false, reason: 'not-found', message: 'There is no such lab test in your record.' };
  // A kept-apart row named like a core test (an old "creatinine" may be urine, US-12 AC11): the add would
  // write the core value, which this page never shows. It goes on the core test's own row (US-66 AC5).
  if (bloodTestKeyOf(named.metricName)) return { ok: false, reason: 'core-name', message: 'Add this test from its row in Blood tests.' };
  const unit = edit.unit ?? displayLabUnit(named.unit ?? '', resolveLabCatalogEntry(named.metricName));
  const added = addLabValue(file, { metricName: named.metricName, unit, value: edit.value, day: edit.day, existingSeries: true }, now);
  return added.ok ? { ok: true, file: added.file } : added;
}

/**
 * The add sheet's add by name (US-73 AC8): the web's general add (AddLabTest.tsx), health-core's
 * `addLabValue`. A core test's name writes its core row, range-checked (US-66 AC6); a catalogue
 * test keeps its key and canonical unit, and a unit it does not take is refused (US-21 AC3, AC4);
 * any other name is a new test in the unit typed. A held day names what it holds and offers it for
 * correcting only when the number differs in the same unit (US-21 AC13). Never a second row.
 */
export function addByName(file: RoadmapFile, edit: Extract<Edit, { kind: 'labAddName' }>, now: string, choices: UnitChoices): EditOutcome {
  const { name, unit = '' } = edit;
  const added = addLabValue(file, { metricName: name, unit, value: edit.value, day: edit.day }, now);
  if (added.ok) return { ok: true, file: added.file };
  const core = bloodTestKeyOf(name.trim());
  const { bound, refused: _refused, ...refusal } = added;
  // Out of range, in the web's words: the end it missed, in the unit typed.
  const range = bound && core && labRangeMessage(core, unit, bound);
  if (range) return { ...refusal, message: range };
  // The correction is the `correct` edit, which reads its number in the unit the core row shows.
  if (core && refusal.existingId && displayLabUnit(unit) !== cellLabel(core, cellUnitFor(file, core, choices))) {
    const { existingId: _held, ...rest } = refusal;
    return rest;
  }
  return refusal;
}
