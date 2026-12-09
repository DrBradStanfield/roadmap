// The record profile's summary numbers (US-77): the record plan's plain measures as tiles, in
// the tiles' shape the app already draws. A number with its unit and its "what it is" line;
// no status word, tone or explainer that grades it. Ideal body weight carries the height it is for.
import type { RecordPlan } from '../../packages/health-core/src/record-plan';
import { STAT_TILE_ABOUT, type StatTile } from '../../packages/health-core/src/stat-tile-about';
import type { MetricType, UnitSystem } from '../../packages/health-core/src/units';
import { formatDisplayValue, formatHeightDisplay, getDisplayLabel } from '../../packages/health-core/src/units-display';

/** The "what it is" lines of the tiles the record shows (drafts, Brad 2026-12-10): the full plan's lines, less what
 *  only the full plan does with a number. The full plan and the web keep STAT_TILE_ABOUT. */
export const RECORD_TILE_ABOUT = {
  whtr: STAT_TILE_ABOUT.whtr,
  bmi: 'Body mass index: your weight in kilograms divided by your height in metres, squared. It cannot tell muscle from fat.',
  minorBmi: 'Body mass index: your weight in kilograms divided by your height in metres, squared. Children are compared with growth charts instead of BMI.',
  ibw: 'A healthy weight for your height and sex, from the Peterson formula (2016). Your protein amount is worked out from it, not from your current weight.',
  protein: STAT_TILE_ABOUT.protein,
  nonHdl: 'Your total cholesterol minus your HDL cholesterol: the cholesterol in every particle that can build up in artery walls.',
} as const;

/** The record plan's tiles, in the full plan's order: waist-to-height, BMI, ideal body weight, protein. */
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
  // The record plan gives both or neither, and neither for a known minor.
  if (measures.idealBodyWeight !== undefined && measures.proteinTarget !== undefined) {
    tiles.push({
      key: 'ibw', label: 'Ideal body weight',
      value: formatDisplayValue('weight', measures.idealBodyWeight, weightUnits), unit: getDisplayLabel('weight', weightUnits),
      status: { label: `for ${formatHeightDisplay(measures.heightCm, unitSystem)} height` }, about: RECORD_TILE_ABOUT.ibw,
    });
    tiles.push({ key: 'protein', label: 'Daily protein', value: String(measures.proteinTarget), unit: 'g/day', about: RECORD_TILE_ABOUT.protein });
  }
  // Non-HDL cholesterol as on main (Brad 2026-12-09): total cholesterol less HDL from the record's current values,
  // the full plan's own arithmetic (calculations.ts), plain: no status. None when either is missing or set aside.
  const current = (metric: string) => plan.currentRows.find((r) => r.metricType === metric)?.value;
  const total = current('total_cholesterol');
  const hdl = current('hdl');
  if (total !== undefined && hdl !== undefined && !plan.excluded.includes('totalCholesterol') && !plan.excluded.includes('hdlC') && total - hdl > 0) {
    const lipidUnits = unitOverrides.ldl ?? unitSystem;
    const nonHdl = Math.round((total - hdl) * 1e4) / 1e4;
    tiles.push({ key: 'nonHdl', label: 'Non-HDL cholesterol', value: formatDisplayValue('ldl', nonHdl, lipidUnits), unit: getDisplayLabel('ldl', lipidUnits),
      about: RECORD_TILE_ABOUT.nonHdl });
  }
  return tiles;
}
