import { displayLabUnit, resolveLabCatalogEntry } from './lab-catalog';
import { UNIT_DEFS, type MetricType } from './units';
import { sameMetricUnit } from './units-reported';

/** Whether `written` is a known spelling of `unit`, the unit the box for `test` shows. */
export function isOwnUnit(test: string, unit: string, written: string): boolean {
  if (Object.prototype.hasOwnProperty.call(UNIT_DEFS, test)) return sameMetricUnit(test as MetricType, unit, written);
  const entry = resolveLabCatalogEntry(test);
  const key = (u: string) => displayLabUnit(u, entry).toLowerCase().replace(/\s/g, '');
  return key(written) === key(unit) || key(written.replace(/\s/g, '')) === key(unit);
}
