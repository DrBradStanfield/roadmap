import { type UnitSystem } from './units';
import { detectUnitSystem } from './units-locale';

// `measurement` is the phone's CLDR `ms` value ("metric", "ussystem", "uksystem").
// `regionMeasurement` is the region's own value.
export function phoneUnitSystem(locale: string, timeZone: string, measurement?: string, regionMeasurement?: string): UnitSystem {
  if (measurement === 'ussystem') return 'conventional';
  if (measurement && measurement !== regionMeasurement) return 'si';
  return detectUnitSystem(locale, timeZone);
}
