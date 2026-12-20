// The two sides of an upload conflict, a core value each (US-13 AC3b): the report's number and the saved value.
import { limitNumber, withComparator, type Comparator } from './lab-limits';
import { cellFromSI } from './cell-unit';
import { shownValue, type ShownValue } from './cell-input';
import type { OfferedValue } from './import-review';
import { cellUnitFor } from './record-display-units';
import type { RoadmapFile } from './roadmap-file';

/** One side as shown: `text` with any limit sign, `unit` its label, `value` its number in that unit, unrounded. */
export interface ConflictSide { text: string; unit: string; value: number; comparator: Comparator | null }

const atPlaces = (s: ConflictSide, places: number): string =>
  s.comparator ? limitNumber(s.value, places, s.comparator) : s.value.toFixed(places);

/** When the two sides read the same, each at one more decimal than shown (a limit's bound rounded away from its band,
 *  US-12 AC20), so a real conflict stays visible (US-13 AC3); null when they already differ or a side is missing. Both
 *  sides are in the same unit, the one `heldSide` is given. */
export function finerSides(report: ConflictSide | null, saved: ConflictSide | null): { number: string; text: string; saved: string } | null {
  if (!report || !saved || report.text !== saved.text) return null;
  const places = (/\.(\d+)$/.exec(saved.text)?.[1].length ?? 0) + 1;
  const number = atPlaces(report, places);
  return { number, text: withComparator(number, report.comparator), saved: `${withComparator(atPlaces(saved, places), saved.comparator)} ${saved.unit}` };
}

/** The report's side as a row shows it in the person's unit (`shownValue`); null for a lab or a metric the units table lacks. */
export const shownSide = (shown: ShownValue, at: OfferedValue, edit: number | undefined): ConflictSide | null =>
  shown.cell && { text: shown.text, unit: shown.unit, value: cellFromSI(shown.cell.metric, shown.current, shown.cell.unit), comparator: edit === undefined ? at.value.comparator ?? null : null };

/** The iPhone's row, which shows the printed number: the web's side in the record's units, taken when its number is the
 *  printed one (a unit the table reads as the same number, "3" for a grid's "3.0"); else the two already differ. */
export function printedSide(at: OfferedValue | undefined, edit: number | undefined, record: RoadmapFile): ConflictSide | null {
  if (at?.kind !== 'core') return null;
  const shown = shownValue(at, edit, cellUnitFor(record, at.value.metric));
  return Number(shown.number) === (edit ?? at.value.displayValue) ? shownSide(shown, at, edit) : null;
}
