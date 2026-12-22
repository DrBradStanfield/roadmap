import { useState, useEffect, useId, useRef } from 'react';
import { type ChartAnnotation } from '@roadmap/health-core/medication-annotations';
import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  TimeScale,
  Tooltip,
  Filler,
} from 'chart.js';
import annotationPlugin from 'chartjs-plugin-annotation';
import 'chartjs-adapter-date-fns';
import { trackProductEvent } from '../lib/server-api';
import { formatShortDate } from '../lib/constants';
import { mixedUnitsNote } from '@roadmap/health-core/lab-series';

// Register only what we need
Chart.register(LineController, LineElement, PointElement, LinearScale, TimeScale, Tooltip, Filler, annotationPlugin);

// Recorded medication changes on a chart; the iPhone's metric page draws the same indigo.
const MED_ANNOTATION_COLOR = '#6366f1';

/** No chart animation when the person asks for reduced motion (US-06 AC4a); the default otherwise. */
const chartAnimation = () => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? false : undefined);

/** Show only the chosen event's number and redraw the kept chart, not a new one (US-06 AC4a).
 *  A Map, not an object: a row id of `__proto__` is a key like any other (US-06 AC4c). */
function showSelectedEvent(labels: Map<string, { display: boolean }>, selectedId: string | null, chart: Chart | null): void {
  for (const [id, label] of labels) label.display = id === selectedId;
  if (selectedId !== null) chart?.update('none');
}

/** A chart point. `limit`: the value was printed as a limit, and this is how
 *  it reads ("> 1.55"); `y` is its bound (US-12 AC20). */
export interface ChartPoint { x: number; y: number; limit?: string; text?: string }

// Work in whole increments of the finest displayed reading.
// Expand a narrow or flat range instead of rounding neighbouring ticks to the same label.
function readingAxis(points: ChartPoint[], maxDecimals: number) {
  const values = points.map(p => p.y);
  const places = Math.max(...values.map(y =>
    y.toFixed(maxDecimals).split('.')[1]?.replace(/0+$/, '').length ?? 0));
  const scale = 10 ** places;
  const low = Math.floor(Math.min(...values) * scale);
  const high = Math.ceil(Math.max(...values) * scale);
  const power = 10 ** Math.floor(Math.log10(Math.max(1, (high - low) / 5)));
  // Snap both ends outwards. Skip fractional increments and allow up to five intervals.
  const step = [1, 2, 2.5, 5, 10, 20].map(n => n * power).find(n =>
    Number.isInteger(n) && Math.ceil(high / n) - Math.floor(low / n) <= 5)!;
  const first = Math.floor(low / step);
  const intervals = Math.ceil(high / step) - first;
  const count = intervals === 0 ? 5 : Math.max(4, intervals + 1);
  const start = first - Math.floor((count - 1 - intervals) / 2);
  const min = (low >= 0 ? Math.max(0, start) : start) * step;
  return { min: min / scale, max: (min + (count - 1) * step) / scale, count, places };
}

// Generic time-series line chart — used for both core metrics and additional lab values.
// A limit is a hollow dot at its bound, left out of the line (US-12 AC20).
export function TimeSeriesChart({
  title,
  showTitle = true,
  maxDecimals = 10,
  data,
  unit,
  color,
  annotations,
  single = false,
  hidePoints = false,
}: {
  title: string;
  /** False where a heading above already names the chart (the value page, US-62 AC14). */
  showTitle?: boolean;
  maxDecimals?: number;
  data: ChartPoint[];
  unit: string;
  color: string;
  single?: boolean;
  hidePoints?: boolean;
  annotations?: ChartAnnotation[];
}) {
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<Chart | null>(null);
  // Choosing an event only moves its number (US-06 AC4a): the chart is kept, not rebuilt.
  const selectedRef = useRef(selectedEventId);
  selectedRef.current = selectedEventId;
  const labelsRef = useRef(new Map<string, { display: boolean }>());

  useEffect(() => {
    if (single || !canvasRef.current || data.length === 0) return;

    const sorted = [...data].sort((a, b) => a.x - b.x);
    const limits = sorted.filter(point => point.limit);

    const DAY = 86400000;
    const dates = [...sorted.map(point => point.x), ...(annotations ?? []).map(a => a.date)];
    const xMin = Math.min(...dates) - (sorted.length === 1 ? 7 * DAY : 0);
    const xMax = Math.max(...dates) + (sorted.length === 1 ? 7 * DAY : 0);

    if (chartRef.current) {
      chartRef.current.destroy();
    }
    const labels = new Map<string, { display: boolean }>();
    labelsRef.current = labels;
    const keep = <T extends { display: boolean }>(id: string, label: T) => (labels.set(id, label), label);

    const { min, max, count, places } = readingAxis(sorted, unit === 'mmHg' ? 0 : maxDecimals);
    chartRef.current = new Chart(canvasRef.current, {
      type: 'line',
      data: {
        datasets: [{
          data: limits.length ? sorted.filter(point => !point.limit) : sorted,
          borderColor: color,
          backgroundColor: color + '1a',
          pointBackgroundColor: color,
          clip: 8,
          pointRadius: hidePoints ? 0 : 4,
          pointHitRadius: hidePoints ? 5 : 1,
          pointHoverRadius: 7,
          borderWidth: 2,
          tension: 0.3,
          fill: true,
        }, ...(limits.length ? [{
          data: limits,
          showLine: false,
          clip: 8,
          borderColor: color,
          backgroundColor: 'transparent',
          pointBackgroundColor: 'transparent',
          pointBorderColor: color,
          pointBorderWidth: 2,
          pointRadius: 4,
          pointHoverRadius: 7,
          fill: false,
        }] : [])],
      },
      options: {
        responsive: true,
        layout: { padding: 8 },
        maintainAspectRatio: false,
        animation: chartAnimation(),
        plugins: {
          tooltip: {
            callbacks: {
              title: (items) => {
                const x = items[0]?.parsed.x;
                if (x == null) return '';
                return formatShortDate(x);
              },
              label: (item) => (item.raw as ChartPoint).text ?? `${(item.raw as ChartPoint).limit ?? +Number(item.parsed.y).toPrecision(10)} ${unit}`,
            },
          },
          annotation: annotations && annotations.length > 0 ? {
            annotations: Object.fromEntries(annotations.map(({ id, date }, index) => [`med_${id}`, {
              type: 'line' as const,
              xMin: date,
              xMax: date,
              borderColor: MED_ANNOTATION_COLOR,
              borderDash: [4, 4],
              borderWidth: 1,
              label: keep(id, {
                z: 1, // Keep the selected number above later event lines at the same date.
                content: String(index + 1), display: id === selectedRef.current, position: 'start' as const,
                backgroundColor: MED_ANNOTATION_COLOR, font: { size: 10 }, padding: { x: 4, y: 2 },
              }),
            }])),
          } : undefined,
        },
        scales: {
          x: {
            type: 'time',
            min: xMin,
            max: xMax,
            time: {
              minUnit: 'day',
              tooltipFormat: 'MMM d, yyyy',
              displayFormats: { day: 'MMM d', week: 'MMM d', month: 'MMM yyyy', year: 'yyyy' },
            },
            grid: { display: false },
            // Keep the outer observations first. A cluster of dates can be
            // much closer than evenly spaced calendar ticks at the same width.
            afterBuildTicks: scale => {
              const days = [...new Set(sorted.map(point => point.x))];
              const gap = (xMax - xMin) * 104 / Math.max(1, scale.width);
              const last = days[days.length - 1];
              const ticks = [{ value: days[0] }];
              for (const value of days.slice(1)) {
                if (value - ticks[ticks.length - 1].value >= gap && (value === last || last - value >= gap)) {
                  ticks.push({ value });
                }
              }
              scale.ticks = ticks;
            },
            ticks: {
              source: 'data', autoSkip: false, maxRotation: 0, font: { size: 13 },
              callback: value => formatShortDate(Number(value)),
            },
          },
          y: {
            min, max,
            grid: { color: '#f0f0f0' },
            ticks: {
              font: { size: 13 },
              count, autoSkip: false,
              callback: (value) => Number(value).toFixed(places),
            },
            title: { display: true, text: unit, font: { size: 13 } },
          },
        },
      },
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [single, data, title, unit, color, annotations, maxDecimals, hidePoints]);

  useEffect(() => showSelectedEvent(labelsRef.current, selectedEventId, chartRef.current), [selectedEventId]);

  const hasEvents = !!annotations?.length;
  useEffect(() => {
    if (hasEvents) trackProductEvent('medication_history_viewed');
  }, [hasEvents]);

  // The title can be the person's own test name: shown as text and named from it, never copied into an attribute (US-09 AC7l).
  const id = useId();
  const [titleId, chartId, eventsId] = [`${id}title`, `${id}chart`, `${id}events`];
  return (
    <div className="metric-chart-container">
      {showTitle ? <h3 id={titleId}>{title}</h3> : <span id={titleId} hidden>{title}</span>}
      {!single && <div className="metric-chart-canvas-wrap">
        <canvas ref={canvasRef} {...(!showTitle && { role: 'img', 'aria-labelledby': `${titleId} ${chartId}` })} />
        {!showTitle && <span id={chartId} hidden>chart</span>}
      </div>}
      {hasEvents && <span id={eventsId} hidden>recorded medication changes</span>}
      {hasEvents && (
        <ol className="metric-chart-events" aria-labelledby={`${titleId} ${eventsId}`}>
          {annotations.map(annotation => {
            const text = `${formatShortDate(annotation.date)}: ${annotation.label}`;
            return <li key={annotation.id}>
              {single ? text :
              <button type="button" aria-pressed={annotation.id === selectedEventId}
                onFocus={() => setSelectedEventId(annotation.id)}
                onClick={() => setSelectedEventId(annotation.id)}>
                {text}
              </button>}
            </li>;
          })}
        </ol>
      )}
    </div>
  );
}

/** US-21 AC3a: a test reported in more than one unit is listed, not charted. */
export function MixedUnitsNote({ label, units }: { label: string; units: string[] }) {
  return (
    <div className="metric-chart-container">
      <h3>{label}</h3>
      <p className="history-note">{mixedUnitsNote(units)}</p>
    </div>
  );
}
