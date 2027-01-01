import type { HealthResults } from './types';
import { STAT_CARD_EVIDENCE, getBmiEvidence, getIbwEvidence, getProteinEvidence } from './evidence';
import { getEgfrStatus, getHba1cStatus, getLipidStatus, getLpaStatus, getProteinRate } from './calculations';
import { lipidMarkerFor, type LipidMarker } from './suggestions';
import { LIMIT_NOT_GRADED, formatLimit, formatValue, limitLabelValue, limitSIText, type LimitField } from './lab-limits';
import {
  APOB_THRESHOLDS, LDL_THRESHOLDS, NON_HDL_THRESHOLDS, isWaistToHeightElevated, type MetricType, type UnitSystem,
} from './units';
import {
  formatDisplayValue, formatGradedReading, formatGradedValue, formatHeightDisplay, getDisplayLabel,
} from './units-display';
import { METRIC_LABELS } from './mappings';

import { STAT_TILE_ABOUT, STAT_TILE_ABOUT_LAB_EGFR, STAT_TILE_ABOUT_MINOR_BMI, type StatTile, type StatTileKey, type StatTileStatus, type StatTone } from './stat-tile-about';
export { STAT_TILE_ABOUT, STAT_TILE_ABOUT_LAB_EGFR, STAT_TILE_ABOUT_MINOR_BMI, type StatTile, type StatTileKey, type StatTileStatus, type StatTone } from './stat-tile-about';

export interface StatTileOptions {
  unitSystem: UnitSystem;
  unitOverrides?: Partial<Record<MetricType, UnitSystem>>;
  sex?: 'male' | 'female';
}

const TONES: Record<string, StatTone> = {
  'Normal': 'normal', 'Optimal': 'normal', 'Healthy': 'normal',
  'Low Normal': 'info', 'Borderline': 'info', 'Above optimal': 'info', 'Overweight': 'info',
  'Mildly to Moderately Decreased': 'attention', 'High': 'attention', 'Elevated': 'attention',
  'Moderately to Severely Decreased': 'attention', 'Underweight': 'attention',
  'Prediabetic': 'attention',
  'Very High': 'urgent', 'Severely Decreased': 'urgent', 'Kidney Failure': 'urgent',
  'Diabetic': 'urgent',
};

// Name the range, never the person. Tones stay keyed by the grade.
const RANGE_WORD: Record<string, string> = {
  'Underweight': 'Underweight range', 'Overweight': 'Overweight range', 'Obese': 'Obesity range',
  'Prediabetic': 'Prediabetes range', 'Diabetic': 'Diabetes range', 'Kidney Failure': 'eGFR below 15',
};

export const RANGE_NOT_DIAGNOSIS = 'A range is not a diagnosis. Your doctor confirms one.';
const RANGE_TILES = new Set<StatTileKey>(['bmi', 'hba1c', 'egfr']);
export const rangeShown = (tile: Pick<StatTile, 'key' | 'status'>): boolean =>
  RANGE_TILES.has(tile.key) && !!tile.status && tile.status !== NOT_GRADED && tile.status.label !== 'Normal';

const graded = (label: string): StatTileStatus => ({ label, tone: TONES[label] });

// Reuse this exact object. rangeShown and the about line check its identity.
export const NOT_GRADED: StatTileStatus = { label: 'Printed as a limit: not graded' };

const BMI_TONES: Record<string, StatTone> = { Underweight: 'attention', Normal: 'normal', Overweight: 'info' };

function bmiTileStatus(category: string, waistToHeightRatio?: number): StatTileStatus | undefined {
  if (category === 'Overweight' && waistToHeightRatio === undefined) return undefined;
  if (category.startsWith('Obese')) return { label: 'Obese', tone: 'attention' };
  return { label: category, tone: BMI_TONES[category] };
}

function waistToHeightTileStatus(ratio: number): StatTileStatus {
  return isWaistToHeightElevated(ratio) ? { label: 'Elevated', tone: 'attention' } : { label: 'Healthy', tone: 'normal' };
}

const LIPID_TILES: Record<LipidMarker['kind'], { label: string; thresholds: Parameters<typeof getLipidStatus>[1]; metric: MetricType; evidence: string }> = {
  apoB: { label: 'ApoB', thresholds: APOB_THRESHOLDS, metric: 'apob', evidence: 'apob' },
  nonHdl: { label: 'Non-HDL cholesterol', thresholds: NON_HDL_THRESHOLDS, metric: 'ldl', evidence: 'non-hdl' },
  ldl: { label: METRIC_LABELS.ldl, thresholds: LDL_THRESHOLDS, metric: 'ldl', evidence: 'ldl' },
};

export function statTiles(results: HealthResults, { unitSystem, unitOverrides, sex }: StatTileOptions): StatTile[] {
  const usFor = (metric: MetricType): UnitSystem => unitOverrides?.[metric] ?? unitSystem;
  // Withhold adult BMI and lab grades for known minors.
  const adult = !results.knownMinor;
  const reading = <T>(value: T): T | undefined => (adult ? value : undefined);
  const tiles: Omit<StatTile, 'about'>[] = [];

  if (results.waistToHeightRatio !== undefined) {
    tiles.push({
      key: 'whtr', label: 'Waist-to-height', value: String(results.waistToHeightRatio), unit: '',
      status: waistToHeightTileStatus(results.waistToHeightRatio), evidence: STAT_CARD_EVIDENCE['whtr'],
    });
  }
  if (results.bmi !== undefined) {
    tiles.push({
      key: 'bmi', label: 'BMI', value: String(results.bmi), unit: '',
      status: reading(bmiTileStatus(results.bmiCategory!, results.waistToHeightRatio)),
      evidence: sex ? reading(getBmiEvidence(results.bmi, sex, results.waistToHeightRatio)) : undefined,
    });
  }
  if (adult && results.idealBodyWeight !== undefined && results.proteinTarget !== undefined) {
    tiles.push({
      key: 'ibw', label: 'Ideal body weight',
      value: formatDisplayValue('weight', results.idealBodyWeight, usFor('weight')), unit: getDisplayLabel('weight', usFor('weight')),
      status: { label: `for ${formatHeightDisplay(results.heightCm, unitSystem)} height` },
      evidence: sex ? getIbwEvidence(sex) : undefined,
    });
    const rate = getProteinRate(results.eGFR);
    tiles.push({
      key: 'protein', label: 'Protein target', value: String(results.proteinTarget), unit: 'g/day',
      status: { label: `${rate.toFixed(1)} g/kg ideal weight` },
      evidence: getProteinEvidence(results.idealBodyWeight, rate, results.eGFR),
    });
  }
  // Even a limit the plan graded may leave the tile’s own grade undecided.
  const worded = (field: LimitField) => {
    const limit = results.limits?.[field];
    return !limit || limitLabelValue(field, limit.comparator, limit.bound) !== null;
  };
  const tileStatus = (field: LimitField | null, value: number | undefined, grade: (v: number) => StatTileStatus | undefined) =>
    value === undefined ? NOT_GRADED : field && !worded(field) ? undefined : grade(value);
  const marker = lipidMarkerFor(results, results);
  if (marker) {
    const tile = LIPID_TILES[marker.kind];
    const u = usFor(tile.metric);
    tiles.push({
      key: marker.kind, label: tile.label,
      // Keep the displayed value on the graded side of the target. Show limits as printed.
      value: marker.limit ? formatLimit(tile.metric, marker.limit, u) : formatGradedValue(tile.metric, marker.value, u, marker.target),
      unit: getDisplayLabel(tile.metric, u),
      status: tileStatus(marker.kind === 'nonHdl' ? null : marker.kind === 'apoB' ? 'apoB' : 'ldlC', marker.value,
        (v) => reading(graded(getLipidStatus(v, tile.thresholds)))),
      evidence: reading(STAT_CARD_EVIDENCE[tile.evidence]),
    });
  }
  const ungraded = (field: LimitField) => (results.limits?.[field]?.graded === false ? results.limits[field] : undefined);
  for (const [field, key, label, metric] of [['apoB', 'apoB', 'ApoB', 'apob'], ['ldlC', 'ldl', METRIC_LABELS.ldl, 'ldl']] as const) {
    const limit = ungraded(field);
    if (limit && marker?.kind !== key) {
      tiles.push({ key, label, value: formatLimit(metric, limit, usFor(metric)), unit: getDisplayLabel(metric, usFor(metric)), status: NOT_GRADED });
    }
  }
  const egfrLimit = results.limits?.labEgfr;
  if (adult && (results.eGFR !== undefined || egfrLimit)) {
    tiles.push({
      key: 'egfr', label: 'eGFR', value: egfrLimit ? limitSIText('labEgfr', egfrLimit) : String(results.eGFR), unit: 'mL/min/1.73m²',
      status: tileStatus('labEgfr', results.eGFR, (v) => graded(getEgfrStatus(v))), evidence: STAT_CARD_EVIDENCE['egfr'],
    });
  }
  const lpaLimit = results.limits?.lpa;
  if (results.lpa !== undefined || lpaLimit) {
    tiles.push({
      key: 'lpa', label: 'Lp(a)', value: lpaLimit ? limitSIText('lpa', lpaLimit) : formatGradedReading('lpa', results.lpa!, 'si'), unit: 'nmol/L',
      status: tileStatus('lpa', results.lpa, (v) => reading(graded(getLpaStatus(v)))), evidence: reading(STAT_CARD_EVIDENCE['lpa']),
    });
  }
  const hba1cLimit = results.limits?.hba1c;
  if (results.hba1c !== undefined || hba1cLimit) {
    tiles.push({
      key: 'hba1c', label: 'HbA1c',
      value: hba1cLimit
        ? formatValue('hba1c', hba1cLimit.bound, usFor('hba1c'), hba1cLimit.comparator)
        : formatGradedReading('hba1c', results.hba1c!, usFor('hba1c')),
      unit: getDisplayLabel('hba1c', usFor('hba1c')),
      status: tileStatus('hba1c', results.hba1c, (v) => reading(graded(getHba1cStatus(v)))), evidence: reading(STAT_CARD_EVIDENCE['hba1c']),
    });
  }
  return tiles.map((t) => {
    const label = t.status && RANGE_WORD[t.status.label];
    return {
      ...t,
      ...(t.status && label ? { status: { ...t.status, label } } : {}),
      about: `${!adult && t.key === 'bmi' ? STAT_TILE_ABOUT_MINOR_BMI
        : t.key === 'egfr' && (results.eGFRFromLab || results.limits?.labEgfr) ? STAT_TILE_ABOUT_LAB_EGFR : STAT_TILE_ABOUT[t.key]}${t.status === NOT_GRADED ? ` ${LIMIT_NOT_GRADED}` : ''}${rangeShown(t) ? ` ${RANGE_NOT_DIAGNOSIS}` : ''}`,
    };
  });
}

export function statTileText(tile: StatTile): string {
  if (!tile.unit) return tile.value;
  return `${tile.value}${tile.key === 'protein' ? '' : ' '}${tile.unit}`;
}
