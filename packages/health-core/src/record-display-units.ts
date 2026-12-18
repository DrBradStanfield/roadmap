// Per-test display units on the phone (US-25 AC17e), the web's per-field unit chips
// (HealthTool.tsx handleToggleFieldUnit): a device preference, never written to the record.
// Lp(a)'s unit is the record's own (US-05 AC2, US-25 AC20).
import type { RoadmapFile } from './roadmap-file';
import { BLOOD_TEST_METRICS } from './mappings';
import { unitSystemOf, type LpaUnit, type MetricType, type UnitSystem } from './units';
import { hasUnitChoice } from './units-display';
import { recordLpaUnit, type CellUnit } from './cell-unit';

/** Per-test display units, the web's per-field toggles (US-25 AC17e). Like the web's, they are
 *  this device's preference, never written to the record, and the master switch clears them. */
export type UnitChoices = Partial<Record<MetricType, UnitSystem>>;

/** The tests the web gives a unit chip: weight, waist and the blood tests whose units differ
 *  (`hasUnitChoice`, so not PSA), but Lp(a), which has its own three-unit control (US-05 AC2). */
export const SWITCHABLE = new Set<string>(['weight', 'waist', ...BLOOD_TEST_METRICS]
  .filter((metric) => metric !== 'lpa' && hasUnitChoice(metric as MetricType)));

/** The record's units, the master switch: metric unless it says US. */
export function unitsOf(file: RoadmapFile): UnitSystem {
  return unitSystemOf(file.profile);
}

/** The units one metric shows and is typed in. */
export function systemFor(file: RoadmapFile, metric: string, choices: UnitChoices = {}): UnitSystem {
  return choices[metric as MetricType] ?? unitsOf(file);
}

/** Lp(a)'s unit (US-05 AC2): the record's `profile.lpaUnit`, the web's three-unit control, so a
 *  choice follows the user across devices; with none, health-core's default for the units. */
export function lpaUnitOf(file: RoadmapFile): LpaUnit {
  return recordLpaUnit(file.profile.lpaUnit, file.profile.unitSystem);
}

/** The unit one metric shows and is typed in: Lp(a)'s own, else its system. */
export function cellUnitFor(file: RoadmapFile, metric: string, choices: UnitChoices = {}): CellUnit {
  return metric === 'lpa' ? lpaUnitOf(file) : systemFor(file, metric, choices);
}
