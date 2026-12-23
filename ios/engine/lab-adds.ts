import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { addLabValue } from '../../packages/health-core/src/record-edits';
import { compareReadings } from '../../packages/health-core/src/measurement-history';
import { bloodTestKeyOf, isActive, isCoreRow } from '../../packages/health-core/src/blood-tests';
import { displayLabUnit, labSlotKey, resolveLabCatalogEntry } from '../../packages/health-core/src/lab-catalog';
import { cellLabel, labRangeMessage } from '../../packages/health-core/src/cell-unit';
import type { Edit } from './contract';
import type { EditOutcome } from './my-data';
import { cellUnitFor, type UnitChoices } from '../../packages/health-core/src/record-display-units';

// Pass the unit the sheet showed so a row synced in while it was open
// never changes what the number means.
export function addSeriesValue(file: RoadmapFile, edit: Extract<Edit, { kind: 'labAdd' }>, now: string): EditOutcome {
  const rows = file.labValues.filter((row) => !isCoreRow(row) && labSlotKey(row.metricName) === edit.series);
  const named = rows.filter(isActive).sort(compareReadings).at(-1);
  if (!named) return { ok: false, reason: 'not-found', message: 'There is no such lab test in your record.' };
  // An old "creatinine" may be urine. Adding here would write the core value,
  // which this page never shows.
  if (bloodTestKeyOf(named.metricName)) return { ok: false, reason: 'core-name', message: 'Add this test from its row in Blood tests.' };
  const unit = edit.unit ?? displayLabUnit(named.unit ?? '', resolveLabCatalogEntry(named.metricName));
  const added = addLabValue(file, { metricName: named.metricName, unit, value: edit.value, day: edit.day, existingSeries: true }, now);
  return added.ok ? { ok: true, file: added.file } : added;
}

// For a day already recorded, offer correction only when the number differs
// in the same unit. Never add a second row.
export function addByName(file: RoadmapFile, edit: Extract<Edit, { kind: 'labAddName' }>, now: string, choices: UnitChoices): EditOutcome {
  const { name, unit = '' } = edit;
  const added = addLabValue(file, { metricName: name, unit, value: edit.value, day: edit.day }, now);
  if (added.ok) return { ok: true, file: added.file };
  const core = bloodTestKeyOf(name.trim());
  const { bound, refused: _refused, ...refusal } = added;
  const range = bound && core && labRangeMessage(core, unit, bound);
  if (range) return { ...refusal, message: range };
  // The `correct` edit reads its number in the unit the core row shows.
  if (core && refusal.existingId && displayLabUnit(unit) !== cellLabel(core, cellUnitFor(file, core, choices))) {
    const { existingId: _held, ...rest } = refusal;
    return rest;
  }
  return refusal;
}
