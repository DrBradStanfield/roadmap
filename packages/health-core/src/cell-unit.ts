// The unit a core value is shown and typed in (US-05 AC2): one of its metric's
// two systems, or, for Lp(a), one of the three units its field takes, read
// through the unit table (mg/L is a tenth of mg/dL). The website's matrices and
// the iPhone app's My health both read and write through these.

import {
  LPA_UNITS, UNIT_DEFS, fromCanonicalValue, rangeFault, toCanonicalValue, type LpaUnit, type MetricType, type UnitSystem,
  type ValidationRange,
} from './units';
import { formatDisplayValue, getDisplayLabel, getDisplayRange, unitDecimalPlaces } from './units-display';
import { canonicalToReported, lookupUnit, reportedToCanonical } from './units-reported';
import { limitNumber, withComparator, type Comparator } from './lab-limits';

/** The unit a core cell is typed and shown in: one of its metric's two
 *  systems, or, for Lp(a), one of the three units its field takes (US-05
 *  AC2), read through the unit table (mg/L is a tenth of mg/dL). */
export type CellUnit = UnitSystem | LpaUnit;

/** One of Lp(a)'s three units. A record's `profile.lpaUnit` is unchecked: a hand edit can hold anything. */
export const isLpaUnit = (unit: unknown): unit is LpaUnit => (LPA_UNITS as readonly unknown[]).includes(unit);

/** Lp(a)'s unit from the record: its saved choice, else US units give mg/dL and any other nmol/L. */
export function recordLpaUnit(saved: unknown, unitSystem: UnitSystem | undefined): LpaUnit {
  if (isLpaUnit(saved)) return saved;
  return unitSystem === 'conventional' ? 'mg/dL' : 'nmol/L';
}

const isSystem = (unit: CellUnit): unit is UnitSystem => unit === 'si' || unit === 'conventional';

/** A core metric the units table holds. A read value may name any other (the extraction's schema takes any text): it has
 *  no range, unit or step here, and the write refuses it alone (`unknown-metric`). */
export const isCellMetric = (metric: string): metric is MetricType => Object.prototype.hasOwnProperty.call(UNIT_DEFS, metric);

/** A unit a value of `metric` is typed in: one of its two systems, or one of Lp(a)'s three for Lp(a) alone. */
export const unitFits = (metric: MetricType, unit: CellUnit): boolean => isSystem(unit) || (metric === 'lpa' && isLpaUnit(unit));

/** A number typed in `unit`, as the record stores it. */
export function cellToSI(metric: MetricType, typed: number, unit: CellUnit): number {
  return isSystem(unit) ? toCanonicalValue(metric, typed, unit) : reportedToCanonical(metric, typed, unit)!.valueSI;
}

/** A stored value in `unit`, unrounded. */
export function cellFromSI(metric: MetricType, valueSI: number, unit: CellUnit): number {
  return isSystem(unit) ? fromCanonicalValue(metric, valueSI, unit) : canonicalToReported(metric, valueSI, unit)!;
}

/** The decimal places a cell shows in `unit`: Lp(a) at one in mg/dL, none
 *  in nmol/L and mg/L. */
export function cellDecimalPlaces(metric: MetricType, unit: CellUnit): number {
  if (isSystem(unit)) return unitDecimalPlaces(metric, unit);
  const { system, scale } = lookupUnit(metric, unit)!; // every Lp(a) unit is in the unit table
  return unitDecimalPlaces(metric, system, scale);
}

/** A stored value as the cell shows it, at its unit's step. */
export function cellText(metric: MetricType, valueSI: number, unit: CellUnit): string {
  if (isSystem(unit)) return formatDisplayValue(metric, valueSI, unit);
  return cellFromSI(metric, valueSI, unit).toFixed(cellDecimalPlaces(metric, unit));
}

/** A core value's number in a cell's unit: a limit's bound rounded away from
 *  its band, so the shown limit stays true in any unit (US-12 AC20); else `cellText`. */
export function cellNumber(metric: MetricType, valueSI: number, unit: CellUnit, comparator?: Comparator | null): string {
  return comparator ? limitNumber(cellFromSI(metric, valueSI, unit), cellDecimalPlaces(metric, unit), comparator) : cellText(metric, valueSI, unit);
}

/** A stored value as a cell or row shows it: a limit with its symbol, "> 1.55"; else `cellText` (US-12 AC20). */
export function limitCellText(metric: MetricType, valueSI: number, unit: CellUnit, comparator?: Comparator | null): string {
  return withComparator(cellNumber(metric, valueSI, unit, comparator), comparator);
}

/** The unit's label: the system's for the metric, or the Lp(a) unit itself. */
export function cellLabel(metric: MetricType, unit: CellUnit): string {
  return isSystem(unit) ? getDisplayLabel(metric, unit) : unit;
}

/** The range a value typed in `unit` must fall in: the system's, or the
 *  canonical range in that Lp(a) unit (0–3000 mg/L). */
export function cellRange(metric: MetricType, unit: CellUnit): ValidationRange {
  if (isSystem(unit)) return getDisplayRange(metric, unit);
  const range = UNIT_DEFS[metric].validationRange.si; // Lp(a)'s canonical unit is its SI one
  return { ...range, min: cellFromSI(metric, range.min, unit), max: cellFromSI(metric, range.max, unit) };
}

/** The words for a number past one end of the metric's range, in `display` units: the web's
 *  matrix and lab add, and the iPhone's add by name (US-66 AC6). */
export function rangeMessage(metric: MetricType, display: CellUnit, fault: 'above' | 'below'): string {
  return rangeWords(cellRange(metric, display), cellLabel(metric, display), fault);
}

function rangeWords(range: ValidationRange, unit: string, fault: 'above' | 'below'): string {
  return fault === 'below' ? `${range.minExclusive ? 'Must be above' : 'Min'} ${range.min} ${unit}` : `Max ${range.max} ${unit}`;
}

/** `rangeMessage` for a number typed in `display` past an end of its range, else null: the web's
 *  typed cells and the iPhone's adds and corrections say the same (US-25 AC44). */
export function typedRangeError(metric: MetricType, typed: number, display: CellUnit): string | null {
  const fault = rangeFault(cellRange(metric, display), typed);
  return fault ? rangeMessage(metric, display, fault) : null;
}

/** `rangeMessage` for a value typed in a printed unit (a lab add by name): the range in that
 *  unit, Lp(a)'s own when it is one of its three (mg/L reads "Max 3000 mg/L", not mg/dL's). A
 *  unit that is a multiple of a system's label gets that system's range scaled into it, named as
 *  typed (ApoB in mg/L reads "Max 3000 mg/L", not "Max 3 g/L"). Null when the metric does not take the unit. */
export function labRangeMessage(metric: MetricType, typedUnit: string, fault: 'above' | 'below'): string | null {
  const alias = lookupUnit(metric, typedUnit);
  if (!alias) return null;
  const scale = alias.scale ?? 1;
  const same = (unit: LpaUnit) => {
    const own = lookupUnit(metric, unit);
    return own?.system === alias.system && (own.scale ?? 1) === scale;
  };
  const lpa = metric === 'lpa' && LPA_UNITS.find(same);
  if (lpa || scale === 1) return rangeMessage(metric, lpa || alias.system, fault);
  // × 1/scale, as `canonicalToReported` reads a stored value into a printed unit.
  const range = cellRange(metric, alias.system);
  return rangeWords({ ...range, min: range.min * (1 / scale), max: range.max * (1 / scale) }, typedUnit.trim(), fault);
}
