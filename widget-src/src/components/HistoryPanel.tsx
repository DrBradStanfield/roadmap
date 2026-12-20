import { useEffect, useId, useRef } from 'react';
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
import 'chartjs-adapter-date-fns';
import { formatShortDate } from '../lib/constants';
import { mixedUnitsNote } from '@roadmap/health-core/lab-series';

// Register only what we need
Chart.register(LineController, LineElement, PointElement, LinearScale, TimeScale, Tooltip, Filler);

/** No chart animation when the person asks for reduced motion (US-06 AC4a); the default otherwise. */
const chartAnimation = () => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? false : undefined);

/** A chart point. `limit`: the value was printed as a limit, and this is how
 *  it reads ("> 1.55"); `y` is its bound (US-12 AC20). */
export interface ChartPoint { x: number; y: number; limit?: string }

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
}: {
  title: string;
  /** False where a heading above already names the chart (the value page, US-62 AC14). */
  showTitle?: boolean;
  maxDecimals?: number;
  data: ChartPoint[];
  unit: string;
  color: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<Chart | null>(null);
  useEffect(() => {
    if (!canvasRef.current || data.length === 0) return;

    const sorted = [...data].sort((a, b) => a.x - b.x);
    const limits = sorted.filter(point => point.limit);

    const DAY = 86400000;
    const dates = sorted.map(point => point.x);
    const xMin = Math.min(...dates) - (sorted.length === 1 ? 7 * DAY : 0);
    const xMax = Math.max(...dates) + (sorted.length === 1 ? 7 * DAY : 0);

    if (chartRef.current) {
      chartRef.current.destroy();
    }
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
          pointRadius: 4,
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
              label: (item) => `${(item.raw as ChartPoint).limit ?? +Number(item.parsed.y).toPrecision(10)} ${unit}`,
            },
          },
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
  }, [data, title, unit, color, maxDecimals]);

  // The title can be the person's own test name: shown as text and named from it, never copied into an attribute (US-09 AC7l).
  const id = useId();
  const [titleId, chartId] = [`${id}title`, `${id}chart`];
  return (
    <div className="metric-chart-container">
      {showTitle ? <h3 id={titleId}>{title}</h3> : <span id={titleId} hidden>{title}</span>}
      <div className="metric-chart-canvas-wrap">
        <canvas ref={canvasRef} {...(!showTitle && { role: 'img', 'aria-labelledby': `${titleId} ${chartId}` })} />
        {!showTitle && <span id={chartId} hidden>chart</span>}
      </div>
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
