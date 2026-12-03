// The units a new record starts in on the phone (US-05 AC8, US-54 AC6): the web's first-visit
// rule (detectUnitSystem, units.ts) with the phone's measurement system as an input. The iPhone
// asks it through the engine's optional door `phoneUnitSystem` and keeps no copy of it.
import { type UnitSystem } from './units';
import { detectUnitSystem } from './units-locale';

/**
 * `measurement`: the phone's measurement system, as CLDR's `ms` keyword names it ("metric",
 * "ussystem", "uksystem"); `regionMeasurement`: the region's own one. The US system gives US
 * units wherever the phone is; another system chosen over the region's gives metric; else the
 * region and time zone decide, as on the web. A browser has no measurement system to send.
 */
export function phoneUnitSystem(locale: string, timeZone: string, measurement?: string, regionMeasurement?: string): UnitSystem {
  if (measurement === 'ussystem') return 'conventional';
  if (measurement && measurement !== regionMeasurement) return 'si';
  return detectUnitSystem(locale, timeZone);
}
