// The two sides of an upload conflict, a core value each (US-13 AC3b): the report's number and the saved value.
import { limitNumber, withComparator, type Comparator } from './lab-limits';
import { cellFromSI } from './cell-unit';
import type { ShownValue } from './cell-input';
import type { OfferedValue } from './import-review';
import { normaliseUnit } from './units-reported';

/** One side as shown: `text` with any limit sign, `unit` its label, `value` its number in that unit, unrounded. */
export interface ConflictSide { text: string; unit: string; value: number; comparator: Comparator | null }

const atPlaces = (s: ConflictSide, places: number): string =>
  s.comparator ? limitNumber(s.value, places, s.comparator) : s.value.toFixed(places);

/** When the two sides read the same, each at one more decimal than shown (a limit's bound rounded away from its band,
 *  US-12 AC20), so a real conflict stays visible (US-13 AC3); null when they already differ or a side is missing. */
export function finerSides(report: ConflictSide | null, saved: ConflictSide | null): { number: string; text: string; saved: string } | null {
  if (!report || !saved || report.text !== saved.text || normaliseUnit(report.unit) !== normaliseUnit(saved.unit)) return null;
  const places = (/\.(\d+)$/.exec(saved.text)?.[1].length ?? 0) + 1;
  const number = atPlaces(report, places);
  return { number, text: withComparator(number, report.comparator), saved: `${withComparator(atPlaces(saved, places), saved.comparator)} ${saved.unit}` };
}

/** The report's side as a row shows it in the person's unit (`shownValue`); null for a lab or a metric the units table lacks. */
export const shownSide = (shown: ShownValue, at: OfferedValue, edit: number | undefined): ConflictSide | null =>
  shown.cell && { text: shown.text, unit: shown.unit, value: cellFromSI(shown.cell.metric, shown.current, shown.cell.unit), comparator: edit === undefined ? at.value.comparator ?? null : null };

/** The report's side as printed (the iPhone's row): its number and unit, or the edit Save writes, in SI. */
export const printedSide = (facts: { value?: string; unit?: string }, at: OfferedValue | undefined, edit: number | undefined): ConflictSide | null =>
  at?.kind === 'core' && facts.value !== undefined && facts.unit !== undefined
    ? { text: facts.value, unit: facts.unit, value: edit ?? at.value.displayValue, comparator: edit === undefined ? at.value.comparator ?? null : null } : null;
