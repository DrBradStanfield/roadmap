import { limitNumber, withComparator, type Comparator } from './lab-limits';
import { cellFromSI } from './cell-unit';
import { shownValue, type ShownValue } from './cell-input';
import type { OfferedValue } from './import-review';
import { cellUnitFor } from './record-display-units';
import type { RoadmapFile } from './roadmap-file';

/** `text` includes any comparator; `value` is unrounded in `unit`. */
export interface ConflictSide { text: string; unit: string; value: number; comparator: Comparator | null }

const atPlaces = (s: ConflictSide, places: number): string => (s.comparator ? limitNumber(s.value, places, s.comparator) : s.value.toFixed(places));

/** Round a limit away from its band when showing an extra decimal to expose a conflict. */
export function finerSides(report: ConflictSide | null, saved: ConflictSide | null): { number: string; text: string; saved: string } | null {
  if (!report || !saved || report.unit !== saved.unit || report.text !== saved.text) return null;
  const places = (/\.(\d+)$/.exec(saved.text)?.[1]?.length ?? 0) + 1;
  const number = atPlaces(report, places);
  return { number, text: withComparator(number, report.comparator), saved: `${withComparator(atPlaces(saved, places), saved.comparator)} ${saved.unit}` };
}

export const shownSide = (shown: ShownValue, at: OfferedValue, edit: number | undefined): ConflictSide | null => shown.cell && { text: shown.text, unit: shown.unit, value: cellFromSI(shown.cell.metric, shown.current, shown.cell.unit), comparator: edit === undefined ? at.value.comparator ?? null : null };

/** The iPhone shows the printed number. Use record units only if the numbers agree ("3" for "3.0"). */
export function printedSide(at: OfferedValue | undefined, edit: number | undefined, record: RoadmapFile): ConflictSide | null {
  if (at?.kind !== 'core') return null;
  const shown = shownValue(at, edit, cellUnitFor(record, at.value.metric));
  return Number(shown.number) === (edit ?? at.value.displayValue) ? shownSide(shown, at, edit) : null;
}
