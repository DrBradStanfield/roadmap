// My health's rows (US-62 AC8, AC21), the iPhone's layout (ValueRow.swift):
// the name with "detail · date" under it, the recent trend, and the latest
// value with the previous one in brackets over its unit. A tap opens the
// value's page (ValuePage). Phone and desktop alike.

import { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CellUnit } from '@roadmap/health-core/cell-unit';
import { LAB_EGFR, egfrSourceLabels, type ValueSubject } from '@roadmap/health-core/plan-rows';
import type { RecordScreen } from '@roadmap/health-core/record-screen';
import type { DerivedSeries } from '../storage/roadmap-store';
import { type Comparator, limitText } from '@roadmap/health-core/lab-limits';
import type { MyDataRow } from '@roadmap/health-core/record-rows';
import { recentTrend } from '@roadmap/health-core/recent-trend';
import type { TopicId } from '@roadmap/health-core/plan-sections';
import type { MetricType } from '@roadmap/health-core/units';
import { LAB_TINT, METRIC_TINT as TINT } from '@roadmap/health-core/metric-tint';
import { type DayReading } from '@roadmap/health-core/day-readings';
import { trendGeometry } from '../lib/blood-test-cell';
import { monthYear, subjectKey } from '../lib/my-data-rows';
import { SectionIcon, type SectionKey } from './icons';

/** A metric's line colour on its row and its page's chart; a lab test's (null) is one shared slate. */
export const tintOf = (metric: string | null) => (metric && TINT[metric]) || LAB_TINT;

export interface RowContext {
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
  detail: string | null;
  day: string | null;
  latest: string | null;
  previous: string | null;
  unit: string;
  trend: number[];
  tint: string;
}

/** A row or page subject that is the lab's eGFR series. */
export const isLabEgfr = (s: ValueSubject) => s.kind === 'lab' && s.seriesKey === LAB_EGFR;

/** A value's recent days as a small line, as the iPhone draws it (ValueRow.swift
 *  `Sparkline`): the metric's colour, a fading fill under it and a dot on the
 *  newest day. Nothing for fewer than two days. */
export function RowTrend({ points, tint, width = TREND_WIDTH, height = 18, band }: { points: number[]; tint: string; width?: number; height?: number; band?: TrendBand }) {
  // One gradient per row. The id carries no digits, so a render counter can never read as a value (US-09 AC7l).
  const fill = `md-fill${useId().replace(/:/g, '').replace(/\d/g, d => 'abcdefghij'[Number(d)])}`;
  if (points.length < 2) return <span className="md-row-trend" aria-hidden="true">{' '}</span>;
  const { top = 0, height: drawn = height } = band ?? {};
  const { coords, line, area } = trendGeometry(points, undefined, width, drawn, drawn);
  const [lastX, lastY] = coords[coords.length - 1];
  return (
    <svg className="md-row-trend" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={tint} stopOpacity="0.125"/>
          <stop offset="1" stopColor={tint} stopOpacity="0"/>
        </linearGradient>
      </defs>
      <g transform={`translate(0,${top})`}>
      {area && <path d={area} fill={`url(#${fill})`}/>}
      {area && <path d={line} fill="none" stroke={tint} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>}
      <circle cx={lastX} cy={lastY} r="2" fill={tint}/>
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
const MetricRow = memo(function MetricRow({ row, onOpen }: { row: RowModel; onOpen?: (subject: ValueSubject, from?: Element) => void }) {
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
  const Container = onOpen ? 'button' : 'div';
  return (
    <li>
      <Container type={onOpen ? 'button' : undefined} className={row.subject.kind === 'bp' ? 'md-row md-row-pressure' : 'md-row'} onClick={onOpen && (e => onOpen(row.subject, e.currentTarget))}>
        <span className="md-row-name" ref={name}>
          <span className="md-row-label">{row.label}</span>
          {(row.detail || date) && (
            // The date is one unit, so a wrap falls only at the "·" (H104, US-62 AC8a).
            <span className="md-row-meta">{row.detail && date ? `${row.detail} · ` : row.detail}{date && <span className="md-row-date">{date}</span>}</span>
          )}
        </span>
        <RowTrend points={row.trend} tint={row.tint} width={fit?.width} height={fit?.height} band={fit?.band}/>
        <span className="md-row-reading">
          {row.latest ? (
            <>
              <span className="md-row-value" aria-hidden="true">
                <span className="md-row-latest">{row.latest}</span>
                {/* The value breaks only at this space, so it stays in its 104px track (H108, US-62 AC28). */}
                {row.previous && <>{' '}<span className="md-row-prev">({row.previous})</span></>}
              </span>
              <span className="hr-sr-only">{[row.latest, row.previous && `previous ${row.previous}`].filter(Boolean).join(', ')}</span>
              <span className="md-row-unit">{row.unit}</span>
            </>
          ) : <span className="md-row-add">Add</span>}
        </span>
      </Container>
    </li>
  );
});

export const libraryMetric = (s: ValueSubject) => s.kind === 'bp' ? 'blood_pressure' : s.kind === 'lab' ? s.seriesKey : s.metric;

/** A list of rows, the iPhone's ValueRow list. */
export function MetricRows({ rows, onOpen }: { rows: RowModel[]; onOpen?: (s: ValueSubject, from?: Element) => void }) {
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

// The screen names the pages for derived rows, including which lab eGFR to replace.
export function recordRows(screen: RecordScreen<unknown> | undefined, series: DerivedSeries, withoutWeight: boolean) {
  const rows: Partial<Record<TopicId, RowModel[]>> = {};
  if (!screen) return rows;
  const { vitals, bloodTests, psa, labTests, planRows, egfr } = screen.myData;
  const pages = new Map<string, RowModel>();
  function add(r: MyDataRow) {
    const subject: ValueSubject = r.series === 'lab' ? { kind: 'lab', seriesKey: r.metric }
      : r.metric === 'blood_pressure' ? { kind: 'bp' } : { kind: 'core', metric: r.metric as MetricType };
    const row = {
      subject, label: r.label, unit: r.unit, latest: r.latest?.value ?? null, day: r.latest?.day ?? null,
      previous: r.previous, trend: r.trend, tint: tintOf(r.series ? null : r.metric),
      detail: r.metric === 'weight' && !r.series ? planRows.weightTarget : r.target,
    };
    pages.set(subjectKey(subject), row);
    return row;
  }
  vitals.forEach(add);
  // A saved PSA is a plain row here while no prostate question shows it, as on the iPhone (planRows.listsPsa, US-77 AC48).
  const blood = [...bloodTests, ...planRows.listsPsa ? [psa] : []].map(add);
  const labs = labTests.map(add);
  const row = (key: string) => pages.get(key)!;
  const tiles = 'tiles' in screen.plan ? screen.plan.tiles : [];
  const [latest, previous] = series.whtr;
  const measurement = row('waist');
  const waist = latest ? {
    ...measurement, key: 'whtr', label: 'Waist-to-height', unit: '', day: latest.day,
    detail: measurement.day === latest.day ? `${measurement.latest} ${measurement.unit}` : null,
    latest: latest.ratio.toFixed(2), previous: previous?.ratio.toFixed(2) ?? null,
    trend: recentTrend(series.whtr, new Date()).map(p => p.ratio),
  } : measurement;
  rows.weight = [waist, ...withoutWeight ? [] : [row('weight')], row('hba1c')];
  const kidney = egfr && planRows.egfrOpens ? [{
    ...row(planRows.egfrOpens), key: 'egfr', label: 'eGFR', latest: egfr.value, day: egfr.day,
    previous: egfr.previous, unit: egfr.unit, detail: egfrSourceLabels[egfr.source], trend: egfr.trend, tint: tintOf('creatinine'),
  }] : [];
  rows.bloodPressure = [row('bp'), row('creatinine'), ...kidney];
  rows.bloodTests = [...blood.flatMap(r => subjectKey(r.subject) === 'creatinine' ? [r, ...kidney] : [r]),
    ...labs.filter(r => subjectKey(r.subject) !== planRows.egfrHides)];
  rows.cholesterol = planRows.cholesterol.map(key => {
    if (key !== 'nonHdl') return row(key);
    const tile = tiles.find(t => t.key === key)!;
    return { ...row(planRows.nonHdlOpens!), key, label: tile.label, latest: tile.value, unit: tile.unit, previous: null, trend: [] };
  });
  return rows;
}
