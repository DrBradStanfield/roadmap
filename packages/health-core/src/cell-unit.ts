import {
  LPA_UNITS, UNIT_DEFS, fromCanonicalValue, rangeFault, toCanonicalValue, type LpaUnit, type MetricType, type UnitSystem,
  type ValidationRange,
} from './units';
import { formatDisplayValue, getDisplayLabel, getDisplayRange, unitDecimalPlaces } from './units-display';
import { canonicalToReported, lookupUnit, reportedToCanonical } from './units-reported';
import { limitNumber, withComparator, type Comparator } from './lab-limits';

// Lp(a) units are for Lp(a) alone. One mg/L is a tenth of one mg/dL.
export type CellUnit = UnitSystem | LpaUnit;

// A record's `profile.lpaUnit` is unchecked. A hand edit can hold anything.
export const isLpaUnit = (unit: unknown): unit is LpaUnit => (LPA_UNITS as readonly unknown[]).includes(unit);

export function recordLpaUnit(saved: unknown, unitSystem: UnitSystem | undefined): LpaUnit {
  if (isLpaUnit(saved)) return saved;
  return unitSystem === 'conventional' ? 'mg/dL' : 'nmol/L';
}

const isSystem = (unit: CellUnit): unit is UnitSystem => unit === 'si' || unit === 'conventional';

// The extraction schema takes any text. Refuse only the unknown metric on write.
export const isCellMetric = (metric: string): metric is MetricType => Object.prototype.hasOwnProperty.call(UNIT_DEFS, metric);

export const unitFits = (metric: MetricType, unit: CellUnit): boolean => isSystem(unit) || (metric === 'lpa' && isLpaUnit(unit));

export function cellToSI(metric: MetricType, typed: number, unit: CellUnit): number {
  return isSystem(unit) ? toCanonicalValue(metric, typed, unit) : reportedToCanonical(metric, typed, unit)!.valueSI;
}

// A stored value in `unit`, unrounded.
export function cellFromSI(metric: MetricType, valueSI: number, unit: CellUnit): number {
  return isSystem(unit) ? fromCanonicalValue(metric, valueSI, unit) : canonicalToReported(metric, valueSI, unit)!;
}

// Lp(a) shows one decimal place in mg/dL and none in nmol/L or mg/L.
export function cellDecimalPlaces(metric: MetricType, unit: CellUnit): number {
  if (isSystem(unit)) return unitDecimalPlaces(metric, unit);
  const { system, scale } = lookupUnit(metric, unit)!; // every Lp(a) unit is in the unit table
  return unitDecimalPlaces(metric, system, scale);
}

export function cellText(metric: MetricType, valueSI: number, unit: CellUnit): string {
  if (isSystem(unit)) return formatDisplayValue(metric, valueSI, unit);
  return cellFromSI(metric, valueSI, unit).toFixed(cellDecimalPlaces(metric, unit));
}

// Round a limit's bound away from its band so the shown limit stays true in any unit.
export function cellNumber(metric: MetricType, valueSI: number, unit: CellUnit, comparator?: Comparator | null): string {
  return comparator ? limitNumber(cellFromSI(metric, valueSI, unit), cellDecimalPlaces(metric, unit), comparator) : cellText(metric, valueSI, unit);
}

export function limitCellText(metric: MetricType, valueSI: number, unit: CellUnit, comparator?: Comparator | null): string {
  return withComparator(cellNumber(metric, valueSI, unit, comparator), comparator);
}

export function cellLabel(metric: MetricType, unit: CellUnit): string {
  return isSystem(unit) ? getDisplayLabel(metric, unit) : unit;
}

export function cellRange(metric: MetricType, unit: CellUnit): ValidationRange {
  if (isSystem(unit)) return getDisplayRange(metric, unit);
  const range = UNIT_DEFS[metric].validationRange.si; // Lp(a)'s canonical unit is its SI one
  return { ...range, min: cellFromSI(metric, range.min, unit), max: cellFromSI(metric, range.max, unit) };
}

export function rangeMessage(metric: MetricType, display: CellUnit, fault: 'above' | 'below'): string {
  return rangeWords(cellRange(metric, display), cellLabel(metric, display), fault);
}

function rangeWords(range: ValidationRange, unit: string, fault: 'above' | 'below'): string {
  return fault === 'below' ? `${range.minExclusive ? 'Must be above' : 'Min'} ${range.min} ${unit}` : `Max ${range.max} ${unit}`;
}

export function typedRangeError(metric: MetricType, typed: number, display: CellUnit): string | null {
  const fault = rangeFault(cellRange(metric, display), typed);
  return fault ? rangeMessage(metric, display, fault) : null;
}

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
  const range = cellRange(metric, alias.system);
  return rangeWords({ ...range, min: range.min * (1 / scale), max: range.max * (1 / scale) }, typedUnit.trim(), fault);
}
