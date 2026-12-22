import { nonHdlCholesterol } from './plan-measures';
import type { RecordPlan } from './record-plan';
import { STAT_TILE_ABOUT, type StatTile } from './stat-tile-about';
import type { MetricType, UnitSystem } from './units';
import { formatDisplayValue, formatHeightDisplay, getDisplayLabel } from './units-display';

export const RECORD_TILE_ABOUT = {
  whtr: STAT_TILE_ABOUT.whtr,
  bmi: 'Body mass index: your weight in kilograms divided by your height in metres, squared. It cannot tell muscle from fat.',
  minorBmi: 'Body mass index: your weight in kilograms divided by your height in metres, squared. Children are compared with growth charts instead of BMI.',
  ibw: 'A healthy weight for your height and sex, from the Peterson formula (2016). Your protein amount is worked out from it, not from your current weight.',
  protein: STAT_TILE_ABOUT.protein,
  nonHdl: 'Your total cholesterol minus your HDL cholesterol: the cholesterol in every particle that can build up in artery walls.',
} as const;

export function recordTiles(plan: RecordPlan, unitOverrides: Partial<Record<MetricType, UnitSystem>> = {}): StatTile[] {
  const { measures, unitSystem } = plan;
  const weightUnits = unitOverrides.weight ?? unitSystem;
  const tiles: StatTile[] = [];
  if (measures.waistToHeightRatio !== undefined) {
    tiles.push({ key: 'whtr', label: 'Waist-to-height', value: String(measures.waistToHeightRatio), unit: '', about: RECORD_TILE_ABOUT.whtr });
  }
  if (measures.bmi !== undefined) {
    tiles.push({ key: 'bmi', label: 'BMI', value: String(measures.bmi), unit: '', about: measures.knownMinor ? RECORD_TILE_ABOUT.minorBmi : RECORD_TILE_ABOUT.bmi });
  }
  // The record plan must supply both or neither, and neither for a known minor.
  if (measures.idealBodyWeight !== undefined && measures.proteinTarget !== undefined) {
    tiles.push({
      key: 'ibw', label: 'Ideal body weight',
      value: formatDisplayValue('weight', measures.idealBodyWeight, weightUnits), unit: getDisplayLabel('weight', weightUnits),
      status: { label: `for ${formatHeightDisplay(measures.heightCm, unitSystem)} height` }, about: RECORD_TILE_ABOUT.ibw,
    });
    tiles.push({ key: 'protein', label: 'Daily protein', value: String(measures.proteinTarget), unit: 'g/day', about: RECORD_TILE_ABOUT.protein });
  }
  const current = (metric: string) => plan.currentRows.find((r) => r.metricType === metric);
  const nonHdl = plan.excluded.includes('totalCholesterol') || plan.excluded.includes('hdlC')
    ? undefined : nonHdlCholesterol(current('total_cholesterol'), current('hdl'));
  if (nonHdl !== undefined) {
    const lipidUnits = unitOverrides.ldl ?? unitSystem;
    tiles.push({ key: 'nonHdl', label: 'Non-HDL cholesterol', value: formatDisplayValue('ldl', nonHdl, lipidUnits), unit: getDisplayLabel('ldl', lipidUnits),
      about: RECORD_TILE_ABOUT.nonHdl });
  }
  return tiles;
}
