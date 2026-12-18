// My health's rows (US-62 AC8, AC21), the iPhone's layout (ValueRow.swift):
// the name with "target · date" under it, the recent trend, and the latest
// value with the previous one in brackets over its unit. A tap opens the
// value's page (ValuePage). Phone and desktop alike.

import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import { type ApiMeasurement, BLOOD_PRESSURE_LABEL, METRIC_LABELS } from '@roadmap/health-core/mappings';
import { type CellUnit, cellLabel } from '@roadmap/health-core/cell-unit';
import type { TopicRow } from '@roadmap/health-core/plan-topics';
import { LAB_EGFR, planRows, type ValueSubject } from '@roadmap/health-core/plan-rows';
import type { FormSlots, MyHealthProps } from './MyHealth';
import { type Comparator, limitText, LIMIT_NOT_GRADED } from '@roadmap/health-core/lab-limits';
import { type GradeStatus, gradeWords, limitUngraded, pressureStatus, valueStatus } from '@roadmap/health-core/row-grade';
import { type Grading, type RowTargetPlan, rowTarget } from '@roadmap/health-core/row-target';
import type { MetricType } from '@roadmap/health-core/units';
import { labSeriesRows } from '@roadmap/health-core/lab-series';
import { LAB_TINT, METRIC_TINT as TINT } from '@roadmap/health-core/metric-tint';
import { pressureReadings, readingsOf, trendReadings, type DayReading } from '@roadmap/health-core/day-readings';
import { savedCellText, trendGeometry } from '../lib/blood-test-cell';
import { monthYear } from '../lib/my-data-rows';
import { SectionIcon, type SectionKey } from './icons';
import type { ApiLabValue } from '../lib/api-types';

/** A metric's line colour on its row and its page's chart; a lab test's (null) is one shared slate. */
export const tintOf = (metric: string | null) => (metric && TINT[metric]) || LAB_TINT;

/** Everything the rows and value pages read to grade and print a value. */
export interface RowContext {
  grading: Grading;
  plan: RowTargetPlan | null;
  /** The unit a core metric shows in: its own toggle, Lp(a)'s three-way control, else the page's. */
  unitOf: (metric: MetricType) => CellUnit;
}

/** A pressure as the grid prints it: "128/82". */
export const pressureText = (r: DayReading) => `${halfText(r.value, r.comparator)}/${halfText(r.dia!.value, r.dia!.comparator)}`;
/** One half: a whole number, or a limit with its symbol, rounded away from its band ("< 125"). */
const halfText = (v: number, comparator?: Comparator) => (comparator ? limitText(v, 0, comparator) : String(Math.round(v)));

export interface RowModel {
  /** The row's own key where its subject is another's page (waist-to-height opens the waist's). */
  key?: string;
  subject: ValueSubject;
  label: string;
  target: string | null;
  day: string | null;
  latest: string | null;
  previous: string | null;
  unit: string;
  trend: number[];
  /** Which trend points were printed as a limit: hollow, off the line (US-12 AC20). */
  trendLimits?: boolean[];
  /** Said beside a latest value the plan cannot grade (`LIMIT_NOT_GRADED`). */
  note?: string;
  tint: string;
  status: GradeStatus;
  /** The metric the grade is read for (`gradeWords`). */
  graded: string;
}

/** A row's trend points, and which were printed as a limit. */
function trendOf(readings: DayReading[], isLimit = (r: DayReading) => !!r.comparator): Pick<RowModel, 'trend' | 'trendLimits'> {
  const recent = trendReadings(readings, new Date(), false);
  return { trend: recent.map(r => r.value), trendLimits: recent.map(isLimit) };
}

/** A blood pressure day is a limit when either half was printed as one, as the desktop vitals trend reads it (US-12 AC20a). */
const pressureLimit = (r: DayReading) => !!r.comparator || !!r.dia?.comparator;

export function coreRow(metric: MetricType, history: ApiMeasurement[], ctx: RowContext): RowModel {
  const unit = ctx.unitOf(metric);
  const readings = readingsOf(history, metric);
  const [latest, previous] = readings;
  const status = latest ? valueStatus(metric, latest.value, ctx, latest.comparator) : null;
  return {
    subject: { kind: 'core', metric },
    label: METRIC_LABELS[metric] ?? metric,
    target: rowTarget(metric, unit, ctx.grading, ctx.plan)?.[latest ? 'bare' : 'alone'] ?? null,
    day: latest?.day ?? null,
    latest: latest ? savedCellText(metric, latest.value, unit, latest.comparator) : null,
    previous: previous ? savedCellText(metric, previous.value, unit, previous.comparator) : null,
    unit: cellLabel(metric, unit),
    ...trendOf(readings),
    ...(latest && limitUngraded(metric, status, ctx, latest) ? { note: LIMIT_NOT_GRADED } : {}),
    tint: TINT[metric] ?? LAB_TINT,
    status,
    graded: metric,
  };
}

export function pressureRow(history: ApiMeasurement[], ctx: RowContext): RowModel {
  const readings = pressureReadings(history);
  const [latest, previous] = readings;
  const status = latest ? pressureStatus(latest, ctx) : null;
  return {
    subject: { kind: 'bp' },
    label: BLOOD_PRESSURE_LABEL,
    target: rowTarget('blood_pressure', 'si', ctx.grading, ctx.plan)?.[latest ? 'bare' : 'alone'] ?? null,
    day: latest?.day ?? null,
    latest: latest ? pressureText(latest) : null,
    previous: previous ? pressureText(previous) : null,
    unit: 'mmHg',
    ...trendOf(readings, pressureLimit),
    ...(latest && limitUngraded('blood_pressure', status, ctx, latest) ? { note: LIMIT_NOT_GRADED } : {}),
    tint: TINT.blood_pressure,
    status,
    graded: 'blood_pressure',
  };
}

/** The lab tests beyond the core ones, one row per series, as the grid groups them (health-core's `labSeriesRows`). */
/** A row or page subject that is the lab's eGFR series. */
export const isLabEgfr = (s: ValueSubject) => s.kind === 'lab' && s.seriesKey === LAB_EGFR;

function labRows(labValues: ApiLabValue[]): RowModel[] {
  return labSeriesRows(labValues).map(({ seriesKey, label, target, latest, previous, unit, trend, trendLimits }): RowModel => ({
    subject: { kind: 'lab', seriesKey }, label, target, day: latest.day, latest: latest.value, previous, unit,
    trend, ...(trendLimits && { trendLimits }), tint: LAB_TINT, status: null, graded: '',
  }));
}

/** A value's recent days as a small line, as the iPhone draws it (ValueRow.swift
 *  `Sparkline`): the metric's colour, a fading fill under it and a dot on the
 *  newest day. Nothing for fewer than two days. A day printed as a limit
 *  (`limits[i]`) is a hollow dot at its bound, off the line (US-12 AC20). */
export function RowTrend({ points, limits, tint, width = TREND_WIDTH, height = 18, band }: { points: number[]; limits?: boolean[]; tint: string; width?: number; height?: number; band?: TrendBand }) {
  const fill = `md-fill${useId().replace(/:/g, '')}`; // one gradient per row
  if (points.length < 2) return <span className="md-row-trend" aria-hidden="true">{' '}</span>;
  const { top = 0, height: drawn = height } = band ?? {};
  const { coords, exact, line, area } = trendGeometry(points, limits, width, drawn, drawn);
  const [lastX, lastY] = coords[coords.length - 1];
  const lastLimit = !!limits?.[coords.length - 1];
  return (
    <svg className="md-row-trend" width={width} height={height} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={tint} stopOpacity="0.125"/>
          <stop offset="1" stopColor={tint} stopOpacity="0"/>
        </linearGradient>
      </defs>
      <g transform={`translate(0,${top})`}>
      {area && <path d={area} fill={`url(#${fill})`}/>}
      {area && <path d={line} fill="none" stroke={tint} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>}
      {exact.length === 1 && exact[0] !== coords[coords.length - 1] && <circle cx={exact[0][0]} cy={exact[0][1]} r="1.75" fill={tint}/>}
      {coords.map(([x, y], i) => limits?.[i] && i < coords.length - 1 && (
        <circle key={i} className="md-trend-limit" cx={x} cy={y} r="1.75" fill="none" stroke={tint} strokeWidth="1"/>
      ))}
      <circle className={lastLimit ? 'md-trend-limit' : undefined} cx={lastX} cy={lastY} r="2" fill={lastLimit ? 'none' : tint} stroke={lastLimit ? tint : undefined} strokeWidth={lastLimit ? 1 : undefined}/>
      </g>
    </svg>
  );
}

/** A row trend's width, the iPhone's too (ValueRow.swift `trendWidth`); 44 below 390px wide (styles.css). */
const TREND_WIDTH = 56;
/** Where a row's trend is drawn inside its box: from `top`, `height` tall. */
type TrendBand = { top: number; height: number };
/** The band between the title's cap height (`capTop`) and the date line's baseline, capped at
 *  0.8 x the width and centred there, so a title wrapped at large text never draws a tall spike
 *  (US-62 AC8a). None while the two are not yet a band wider than the line's 2px padding each
 *  side (a measurement still settling): the trend then fills its box. The iPhone's twin is
 *  ValueRow.trendBand. */
export function trendBand(capTop: number, baseline: number, width = TREND_WIDTH): TrendBand | undefined {
  if (!(baseline - capTop > 4)) return undefined;
  const height = Math.min(baseline - capTop, 0.8 * width);
  return { top: capTop + (baseline - capTop - height) / 2, height };
}

let pen: CanvasRenderingContext2D | null | undefined;
/** Where `text`'s words are inked, in viewport px: its first line's cap height and its last
 *  line's baseline, read from the text's line boxes and its font's metrics. Nothing is added to
 *  the text, so nothing can wrap onto a line of its own. Null where the browser cannot say. */
function inkOf(text: Element): { capTop: number; baseline: number } | null {
  const range = document.createRange();
  range.selectNodeContents(text);
  const lines = [...(range.getClientRects?.() ?? [])].filter(line => line.width > 0);
  if (!lines.length) return null;
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return null;
  const font = getComputedStyle(text);
  pen.font = `${font.fontStyle} ${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
  const ink: TextMetrics | undefined = pen.measureText('H'); // nothing on one iOS 26 Safari (US-62 AC8b)
  if (!ink) return null;
  const { fontBoundingBoxDescent: descent, actualBoundingBoxAscent: cap } = ink;
  return { capTop: lines[0].bottom - descent - cap, baseline: lines[lines.length - 1].bottom - descent };
}

/** One row. Screen readers hear "81, previous 74": brackets alone say nothing out loud. */
const MetricRow = memo(function MetricRow({ row, onOpen }: { row: RowModel; onOpen: (subject: ValueSubject, from?: Element) => void }) {
  const date = row.day && monthYear(row.day);
  // The trend is as tall as the name block and drawn over its ink, the title's cap height to the
  // date line's baseline, as the iPhone's row (US-62 AC8a).
  const name = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<{ width: number; height: number; band?: TrendBand }>();
  const measured = useRef<string>();
  useLayoutEffect(() => {
    const block = name.current;
    if (!block || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const box = block.getBoundingClientRect();
      const label = block.querySelector('.md-row-label'), meta = block.querySelector('.md-row-meta');
      const top = label && inkOf(label), bottom = meta && inkOf(meta);
      const width = block.parentElement?.querySelector('.md-row-trend')?.getBoundingClientRect().width || TREND_WIDTH; // the CSS column's
      const band = top && bottom ? trendBand(top.capTop - box.top, bottom.baseline - box.top, width) : undefined;
      const next = box.height ? { width, height: box.height, band } : undefined;
      const key = JSON.stringify(next);
      if (key === measured.current) return; // the same measurement renders nothing
      measured.current = key;
      setFit(next);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(block);
    // A web font swapping in moves the ink without always resizing the block (#1002 R2).
    let live = true;
    document.fonts?.ready.then(() => { if (live) measure(); });
    return () => { live = false; watch.disconnect(); };
  }, []);
  return (
    <li>
      <button type="button" className="md-row" onClick={e => onOpen(row.subject, e.currentTarget)}>
        <span className="md-row-name" ref={name}>
          <span className="md-row-label">{row.label}</span>
          {(row.target || date) && (
            // The date is one unit, so a wrap falls only at the "·" (H104, US-62 AC8a).
            <span className="md-row-meta">{row.target && date ? `${row.target} · ` : row.target}{date && <span className="md-row-date">{date}</span>}</span>
          )}
        </span>
        <RowTrend points={row.trend} limits={row.trendLimits} tint={row.tint} width={fit?.width} height={fit?.height} band={fit?.band}/>
        <span className="md-row-reading">
          {row.latest ? (
            <>
              <span className="md-row-value" aria-hidden="true">
                <span className={`md-row-latest md-status-${row.status ?? 'none'}`} title={row.note}>{row.latest}</span>
                {/* The value breaks only at this space, so it stays in its 104px track (H108, US-62 AC28). */}
                {row.previous && <>{' '}<span className="md-row-prev">({row.previous})</span></>}
              </span>
              <span className="hr-sr-only">{[row.latest, gradeWords(row.status, row.graded) ?? row.note, row.previous && `previous ${row.previous}`].filter(Boolean).join(', ')}</span>
              <span className="md-row-unit">{row.unit}</span>
            </>
          ) : <span className="md-row-add">Add</span>}
        </span>
      </button>
    </li>
  );
});

/** A subject's stable key: a row's React key and its page's tile map key (ValuePage). */
export const subjectKey = (s: ValueSubject) => (s.kind === 'lab' ? `lab:${s.seriesKey}` : s.kind === 'bp' ? 'bp' : s.metric);
export const libraryMetric = (s: ValueSubject) => s.kind === 'bp' ? 'blood_pressure' : s.kind === 'lab' ? s.seriesKey : s.metric;

/** A list of rows, the iPhone's ValueRow list. */
export function MetricRows({ rows, onOpen }: { rows: RowModel[]; onOpen: (s: ValueSubject, from?: Element) => void }) {
  if (rows.length === 0) return null;
  return (
    <ul className="md-rows">
      {rows.map(row => <MetricRow key={row.key ?? subjectKey(row.subject)} row={row} onOpen={onOpen}/>)}
    </ul>
  );
}

/** A My health section (US-62 AC17): its title with its tinted symbol, the title line's
 *  own action on its right (Blood tests' upload), then what the section holds. */
export function TopicHeading({ title, icon, id, action }: { title: string; icon: SectionKey; id: string; action?: React.ReactNode }) {
  return (
    <div className="md-section-head mh-topic-head">
      <h3 className="health-section-title md-section-title" id={id} tabIndex={-1}><SectionIcon section={icon}/>{title}</h3>
      {action}
    </div>
  );
}

/** A row `planTopics` names, as the web draws it (US-62 AC21, AC40); a lab row's limits stay hollow on its trend (US-12 AC20). */
export function rowModels(src: Omit<FormSlots['rows'], 'open' | 'withoutWeight'> & Pick<MyHealthProps, 'tiles' | 'series' | 'egfrCurrent'>): (row: TopicRow) => RowModel | null {
  const labs = new Map(labRows(src.labs).map(r => [subjectKey(r.subject), r]));
  const plan = planRows({
    tiles: src.tiles, series: src.series, egfrCurrent: src.egfrCurrent, labEgfrHeld: labs.has(`lab:${LAB_EGFR}`),
    totalCholesterolDay: readingsOf(src.blood, 'total_cholesterol')[0]?.day ?? null,
  });
  return row => {
    switch (row.kind) {
      case 'core': {
        const core = coreRow(row.metric as MetricType, row.metric === 'waist' || row.metric === 'weight' ? src.vitals : src.blood, src.ctx);
        return row.metric === 'weight' && plan.weightTarget ? { ...core, target: plan.weightTarget } : core;
      }
      case 'bp': return pressureRow(src.vitals, src.ctx);
      case 'whtr': case 'nonHdl': case 'egfr': return plan[row.kind];
      case 'lab': return labs.get(`lab:${row.seriesKey}`) ?? null;
      case 'deviceHealth': return null;
    }
  };
}
