import type { RoadmapFile } from './roadmap-file';
import { BLOOD_TEST_METRICS } from './mappings';
import { unitSystemOf, type LpaUnit, type MetricType, type UnitSystem } from './units';
import { hasUnitChoice } from './units-display';
import { recordLpaUnit, type CellUnit } from './cell-unit';

/** This device’s preferences, never written to the record. The master switch clears them. */
export type UnitChoices = Partial<Record<MetricType, UnitSystem>>;

export const SWITCHABLE = new Set<string>(['weight', 'waist', ...BLOOD_TEST_METRICS]
  .filter((metric) => metric !== 'lpa' && hasUnitChoice(metric as MetricType)));

type ShownIn = { profile: Pick<RoadmapFile['profile'], 'unitSystem' | 'lpaUnit'> };

export function unitsOf(file: ShownIn): UnitSystem {
  return unitSystemOf(file.profile);
}

export function systemFor(file: ShownIn, metric: string, choices: UnitChoices = {}): UnitSystem {
  return choices[metric as MetricType] ?? unitsOf(file);
}

/** Lp(a)’s unit follows the user across devices. */
export function lpaUnitOf(file: ShownIn): LpaUnit {
  return recordLpaUnit(file.profile.lpaUnit, file.profile.unitSystem);
}

/** The unit for both display and entry. */
export function cellUnitFor(file: ShownIn, metric: string, choices: UnitChoices = {}): CellUnit {
  return metric === 'lpa' ? lpaUnitOf(file) : systemFor(file, metric, choices);
}
