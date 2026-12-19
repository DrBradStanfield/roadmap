/**
 * My health's rows built from the plan (US-62 AC21, AC49; US-73 AC7): waist-to-height,
 * non-HDL and the one eGFR row, weight's BMI target line, and the tiles each row's page
 * explains. Plain data, no drawing: the web draws these (MyDataRows.tsx, ValuePage.tsx); the
 * iPhone draws what the engine's screen answer sends from them (`myData.planRows`,
 * record-plan-rows.ts). Which rows a topic lists is `planTopics`'.
 */
import { METRIC_TINT as TINT } from './metric-tint';
import type { EgfrPoint, WhtrPoint } from './plan-series';
import { recentTrend } from './recent-trend';
import type { GradeStatus } from './row-grade';
import type { StatTile } from './stat-tiles';
import { type MetricType, WHTR_TARGET } from './units';

/** What a row opens: a core metric, the blood pressure, or a lab test's series (`labSlotKey`). */
export type ValueSubject = { kind: 'core'; metric: MetricType } | { kind: 'bp' } | { kind: 'lab'; seriesKey: string };

/** The lab eGFR's series key (`labSlotKey`): its own row, page and correction (US-73 AC7). */
export const LAB_EGFR = 'egfr';
export const egfrSourceLabels = { lab: 'Lab result', calculated: 'Calculated' } as const;

/** A row worked out from the plan, in the fields a value row prints. */
export interface PlanRow {
  /** The row's own key: its subject is another's page (waist-to-height opens the waist's). */
  key: 'whtr' | 'nonHdl' | 'egfr';
  subject: ValueSubject;
  label: string;
  target: string | null;
  day: string | null;
  latest: string | null;
  previous: string | null;
  unit: string;
  trend: number[];
  tint: string;
  status: GradeStatus;
  /** The metric the grade is read for (`gradeWords`). */
  graded: string;
}

/** A plan tile's status as a row's grade: amber for attention, red for urgent. */
export const tileGrade = (tile: StatTile | undefined): GradeStatus =>
  tile?.status?.tone === 'urgent' ? 'bad' : tile?.status?.tone === 'attention' ? 'warn' : null;

/** Each tile's explainer on its row's page (US-62 AC26, US-73 AC9), by the page's subject key:
 *  protein follows weight, as its target does; non-HDL is total cholesterol less HDL. */
export const TILE_PAGES: Readonly<Record<string, readonly string[]>> = {
  weight: ['bmi', 'ibw', 'protein'], waist: ['whtr'], hba1c: ['hba1c'], creatinine: ['egfr'], 'lab:egfr': ['egfr'],
  apob: ['apoB'], ldl: ['ldl'], total_cholesterol: ['nonHdl'], lpa: ['lpa'],
};

/** Waist-to-height: the series (waist over the current height), its target "Normal <0.5",
 *  graded by the plan's tile; it opens the waist page. None without a ratio. */
function whtrRow(series: WhtrPoint[], tile: StatTile | undefined, now: Date): PlanRow | null {
  const [latest, previous] = series;
  if (!latest) return null;
  return {
    key: 'whtr', subject: { kind: 'core', metric: 'waist' }, label: 'Waist-to-height', target: WHTR_TARGET,
    day: latest.day, latest: latest.ratio.toFixed(2), previous: previous ? previous.ratio.toFixed(2) : null, unit: '',
    trend: recentTrend(series, now).map(p => p.ratio), tint: TINT.waist, status: tileGrade(tile), graded: 'waist',
  };
}

/** Non-HDL when the plan works it out (its lipid marker's tile), on total cholesterol's day; it opens total cholesterol's page. */
function nonHdlRow(tile: StatTile | undefined, totalDay: string | null): PlanRow | null {
  if (!tile) return null;
  return {
    key: 'nonHdl', subject: { kind: 'core', metric: 'total_cholesterol' }, label: tile.label, target: tile.status?.label ?? null, day: totalDay,
    latest: tile.value, previous: null, unit: tile.unit, trend: [], tint: TINT.total_cholesterol, status: tileGrade(tile), graded: '',
  };
}

/** The page the eGFR row opens: the lab eGFR's when the value is the lab's and the record holds that
 *  series, else creatinine's. */
export const egfrSubject = (lab: boolean, labEgfrHeld: boolean): ValueSubject =>
  (lab && labEgfrHeld ? { kind: 'lab', seriesKey: LAB_EGFR } : { kind: 'core', metric: 'creatinine' });

/** The day and source of the plan's eGFR (the plan's own pick, withLabEgfr). */
export type EgfrCurrent = { day: string; source: 'lab' | 'calculated' };

/**
 * The one eGFR row: the plan's current eGFR, its tile's value and status, on the day and from
 * the source the plan used; the series gives only the previous value and the trend. It opens
 * the page of its source: the lab eGFR's (when the record holds one), or creatinine's. None
 * without the plan's eGFR.
 */
function egfrRow(series: EgfrPoint[], tile: StatTile | undefined, current: EgfrCurrent | null, labEgfrHeld: boolean): PlanRow | null {
  if (!tile || !current) return null;
  const at = series.find(p => p.day === current.day && p.source === current.source);
  const older = series.filter(p => p.day < current.day);
  const lab = current.source === 'lab';
  return {
    key: 'egfr',
    subject: egfrSubject(lab, labEgfrHeld),
    label: 'eGFR', target: [tile.status?.label, egfrSourceLabels[lab ? 'lab' : 'calculated']].filter(Boolean).join(' · '),
    day: current.day, latest: tile.value, previous: older[0] ? String(older[0].value) : null, unit: tile.unit,
    // The plan's point and up to six before it.
    trend: [...(at ? [at] : []), ...older].slice(0, 7).map(p => p.value).reverse(),
    tint: TINT.creatinine, status: tileGrade(tile), graded: '',
  };
}

export interface PlanRowsInput {
  /** The plan's tiles (`statTiles`). */
  tiles: readonly StatTile[];
  /** The record's worked-out series (`egfrSeries`, `whtrSeries`), newest first. */
  series: { egfr: EgfrPoint[]; whtr: WhtrPoint[] };
  egfrCurrent: EgfrCurrent | null;
  /** The record holds a lab eGFR series. */
  labEgfrHeld: boolean;
  /** The newest total cholesterol's day, non-HDL's day. */
  totalCholesterolDay: string | null;
  now?: Date;
}

export interface PlanRows {
  whtr: PlanRow | null;
  nonHdl: PlanRow | null;
  egfr: PlanRow | null;
  /** Weight's target line, the plan's BMI ("BMI 27.4"); null keeps weight's own. */
  weightTarget: string | null;
}

/** The rows the plan gives, each null where the plan has none. */
export function planRows({ tiles, series, egfrCurrent, labEgfrHeld, totalCholesterolDay, now = new Date() }: PlanRowsInput): PlanRows {
  const tileOf = (key: string) => tiles.find(t => t.key === key);
  const bmi = tileOf('bmi');
  return {
    whtr: whtrRow(series.whtr, tileOf('whtr'), now),
    nonHdl: nonHdlRow(tileOf('nonHdl'), totalCholesterolDay),
    egfr: egfrRow(series.egfr, tileOf('egfr'), egfrCurrent, labEgfrHeld),
    weightTarget: bmi ? `${bmi.label} ${bmi.value}` : null,
  };
}
