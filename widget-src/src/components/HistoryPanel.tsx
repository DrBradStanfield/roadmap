import { useState, useEffect, useId, useRef, useMemo, useReducer } from 'react';
import { type UnitSystem, fromCanonicalValue, UNIT_DEFS } from '@roadmap/health-core/units';
import { getDisplayLabel } from '@roadmap/health-core/units-display';
import { detectUnitSystem } from '@roadmap/health-core/units-locale';
import { type ApiMeasurement, METRIC_TO_FIELD, FIELD_METRIC_MAP, METRIC_LABELS } from '@roadmap/health-core/mappings';
import { medicationAnnotations, type ChartAnnotation } from '@roadmap/health-core/medication-annotations';
import { formatValue } from '@roadmap/health-core/lab-limits';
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
import { loadAllHistory, loadLabValues, loadMedicationHistory } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { Sentry } from '../lib/sentry';
import { loadUnitPreference } from '../lib/storage';
import { groupLabHistory } from '../lib/lab-rows';
import { initialHistoryRead, transition, type HistoryRead } from '../lib/history-read';
import { chartTimestamp, formatShortDate } from '../lib/constants';
import { mixedUnitsNote, savedLabText } from '@roadmap/health-core/lab-series';

// Register only what we need
Chart.register(LineController, LineElement, PointElement, LinearScale, TimeScale, Tooltip, Filler, annotationPlugin);

// Recorded medication changes on a chart; the iPhone's metric page draws the same indigo.
const MED_ANNOTATION_COLOR = '#6366f1';

// Chart colors per metric
const METRIC_COLORS: Record<string, string> = {
  weight: '#0ea5e9',
  waist: '#f59e0b',
  hba1c: '#ef4444',
  ldl: '#f97316',
  hdl: '#22c55e',
  triglycerides: '#a855f7',
  total_cholesterol: '#ec4899',
  apob: '#84cc16',
  systolic_bp: '#14b8a6',
  diastolic_bp: '#64748b',
  creatinine: '#6366f1',
  psa: '#d946ef',
  lpa: '#e11d48',
};

function toDisplayValue(metricType: string, value: number, unitSystem: UnitSystem): number {
  const field = METRIC_TO_FIELD[metricType];
  if (!field) return value;
  const metric = FIELD_METRIC_MAP[field];
  if (!metric) return value;
  const display = fromCanonicalValue(metric, value, unitSystem);
  const dp = UNIT_DEFS[metric].decimalPlaces[unitSystem];
  return parseFloat(display.toFixed(dp));
}

function getUnitLabel(metricType: string, unitSystem: UnitSystem): string {
  const field = METRIC_TO_FIELD[metricType];
  if (!field) return '';
  const metric = FIELD_METRIC_MAP[field];
  if (!metric) return '';
  return getDisplayLabel(metric, unitSystem);
}

// Auto-assigned colors for lab value metrics (cycle through a palette)
const LAB_VALUE_PALETTE = [
  '#0ea5e9', '#f97316', '#22c55e', '#a855f7', '#ef4444',
  '#14b8a6', '#ec4899', '#84cc16', '#6366f1', '#f59e0b',
  '#d946ef', '#64748b', '#e11d48', '#059669', '#7c3aed',
];

/** No chart animation when the person asks for reduced motion (US-06 AC4a); the default otherwise. */
const chartAnimation = () => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? false : undefined);

/** Show only the chosen event's number and redraw the kept chart, not a new one (US-06 AC4a).
 *  A Map, not an object: a row id of `__proto__` is a key like any other (US-06 AC4c). */
function showSelectedEvent(labels: Map<string, { display: boolean }>, selectedId: string | null, chart: Chart | null): void {
  for (const [id, label] of labels) label.display = id === selectedId;
  if (selectedId) chart?.update('none');
}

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
  annotations,
}: {
  title: string;
  /** False where a heading above already names the chart (the value page, US-62 AC14). */
  showTitle?: boolean;
  maxDecimals?: number;
  data: ChartPoint[];
  unit: string;
  color: string;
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
    if (!canvasRef.current || data.length === 0) return;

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
  }, [data, title, unit, color, annotations, maxDecimals]);

  useEffect(() => showSelectedEvent(labelsRef.current, selectedEventId, chartRef.current), [selectedEventId]);

  // The title can be the person's own test name: shown as text and named from it, never copied into an attribute (US-09 AC7l).
  const id = useId();
  const [titleId, chartId, eventsId] = [`${id}title`, `${id}chart`, `${id}events`];
  return (
    <div className="metric-chart-container">
      {showTitle ? <h3 id={titleId}>{title}</h3> : <span id={titleId} hidden>{title}</span>}
      <div className="metric-chart-canvas-wrap">
        <canvas ref={canvasRef} {...(!showTitle && { role: 'img', 'aria-labelledby': `${titleId} ${chartId}` })} />
        {!showTitle && <span id={chartId} hidden>chart</span>}
      </div>
      {annotations && annotations.length > 0 && <span id={eventsId} hidden>recorded medication changes</span>}
      {annotations && annotations.length > 0 && (
        <ol className="metric-chart-events" aria-labelledby={`${titleId} ${eventsId}`}>
          {annotations.map(annotation => (
            <li key={annotation.id}>
              <button type="button" aria-pressed={annotation.id === selectedEventId}
                onFocus={() => setSelectedEventId(annotation.id)}
                onClick={() => setSelectedEventId(annotation.id)}>
                {formatShortDate(annotation.date)}: {annotation.label}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

interface HistoryPanelProps {
  /** Pre-select one metric (lightbox embedding). Falls back to ?metric= (the Shopify page). */
  initialMetric?: string;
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

/** What the page reads before every read is in, or after the vitals read failed. */
const NOT_READY: Omit<Extract<HistoryRead, { phase: 'ready' }>, 'phase'> = {
  measurements: [], labVals: [], medHistory: [], selectedMetrics: new Set(), selectedLabMetrics: new Set(),
};

export function HistoryPanel({ initialMetric }: HistoryPanelProps) {
  // The three reads and the ticks taken once they are all in: one state (US-21 AC3b, AC3c).
  const [read, send] = useReducer(transition, null, () =>
    initialHistoryRead(initialMetric ?? new URLSearchParams(window.location.search).get('metric')));
  const { measurements, labVals, medHistory, selectedMetrics, selectedLabMetrics } = read.phase === 'ready' ? read : NOT_READY;
  const [unitSystem] = useState<UnitSystem>(() => loadUnitPreference() ?? detectUnitSystem());
  const [showMedAnnotations, setShowMedAnnotations] = useState(true);

  useEffect(() => {
    // The local store returns the complete history. There is no server page
    // to append, even when the record happens to contain exactly 50 rows.
    // Report each failed read like the main form's first read (US-21 AC3b).
    // A failed lab or medication read leaves its rows empty.
    const report = (error: unknown) => { Sentry.captureException(error, { tags: { area: 'cloud-sync', op: 'load' } }); };
    loadAllHistory().then(rows => send({ type: 'vitalsRead', rows }), error => { send({ type: 'vitalsFailed' }); report(error); });
    loadLabValues().then(rows => send({ type: 'labsRead', rows: rows ?? [] }), error => { send({ type: 'labsRead', rows: [] }); report(error); });
    loadMedicationHistory().then(rows => send({ type: 'medsRead', rows }), error => { send({ type: 'medsRead', rows: [] }); report(error); });
  }, []);

  const toggleMetric = (metric: string) => send({ type: 'toggledMetric', metric });
  const toggleLabMetric = (key: string) => send({ type: 'toggledLab', key });

  const annotationsByMetric = useMemo(
    () => showMedAnnotations ? medicationAnnotations(medHistory) : {},
    [medHistory, showMedAnnotations],
  );

  const annotatedChartVisible = Object.keys(annotationsByMetric)
    .some(metric => selectedMetrics.has(metric) && measurements.some(row => row.metricType === metric));

  useEffect(() => {
    if (annotatedChartVisible) trackProductEvent('medication_history_viewed');
  }, [annotatedChartVisible]);

  // Group measurements by metricType (memoized)
  const { grouped, metricTypes } = useMemo(() => {
    const g: Record<string, ApiMeasurement[]> = {};
    for (const m of measurements) {
      if (!g[m.metricType]) g[m.metricType] = [];
      g[m.metricType].push(m);
    }
    return { grouped: g, metricTypes: Object.keys(g).sort() };
  }, [measurements]);

  // Each chart's points, built once per load: a fresh array every render would
  // rebuild every chart on any tick (US-06 AC4a).
  const chartData = useMemo(() => Object.fromEntries(metricTypes.map((mt) => {
    const metric = FIELD_METRIC_MAP[METRIC_TO_FIELD[mt] ?? ''];
    // A core limit's point reads "> 1.55" (US-12 AC20).
    return [mt, grouped[mt].map((m): ChartPoint => ({
      x: chartTimestamp(m.recordedAt),
      y: toDisplayValue(mt, m.value, unitSystem),
      ...(m.comparator && metric ? { limit: formatValue(metric, m.value, unitSystem, m.comparator) } : {}),
    }))];
  })), [grouped, metricTypes, unitSystem]);

  // One series per lab slot key, so spelling variants share a chart (US-10).
  const { labSeries, labMetricNames, labColorMap } = useMemo(() => {
    const { keys, series } = groupLabHistory(labVals);
    const colors: Record<string, string> = {};
    keys.forEach((key, i) => {
      colors[key] = LAB_VALUE_PALETTE[i % LAB_VALUE_PALETTE.length];
    });
    return { labSeries: series, labMetricNames: keys, labColorMap: colors };
  }, [labVals]);
  const labChartData = useMemo(() => Object.fromEntries(labMetricNames.map((name) => [name, labSeries[name].rows.map((v): ChartPoint => ({
    x: chartTimestamp(v.recordedAt),
    y: v.value,
    ...(v.comparator ? { limit: savedLabText(v.value, v.comparator) } : {}),
  }))])), [labSeries, labMetricNames]);

  return (
    <div className="history-panel">
      <h2>Health History</h2>

      {read.phase === 'loading' ? (
        <p className="history-loading">Loading history...</p>
      ) : read.phase === 'failed' ? (
        <p className="history-empty" role="alert">Your history could not be shown. Reload the page to try again.</p>
      ) : metricTypes.length === 0 && labMetricNames.length === 0 ? (
        <p className="history-empty">No measurements recorded yet.</p>
      ) : (
        <>
          <div className="metric-selector">
            {metricTypes.map((mt) => (
              <label key={mt} className="metric-checkbox">
                <input
                  type="checkbox"
                  checked={selectedMetrics.has(mt)}
                  onChange={() => toggleMetric(mt)}
                />
                <span
                  className="metric-color-dot"
                  style={{ background: METRIC_COLORS[mt] || '#0066cc' }}
                />
                {METRIC_LABELS[mt] || mt}
              </label>
            ))}
          </div>

          {medHistory.length > 0 && (
            <label className="metric-checkbox" style={{ marginBottom: 8 }}>
              <input
                type="checkbox"
                checked={showMedAnnotations}
                onChange={() => setShowMedAnnotations(p => !p)}
              />
              <span className="metric-color-dot" style={{ background: MED_ANNOTATION_COLOR }} />
              Show recorded medication changes
            </label>
          )}

          {annotatedChartVisible && (
            <p className="history-note">Markers show when you recorded a change, which may differ from when treatment changed.</p>
          )}

          {metricTypes
            .filter((mt) => selectedMetrics.has(mt))
            .map((mt) => (
              <TimeSeriesChart
                key={mt}
                title={METRIC_LABELS[mt] || mt}
                data={chartData[mt]}
                unit={getUnitLabel(mt, unitSystem)}
                color={METRIC_COLORS[mt] || '#0066cc'}
                annotations={annotationsByMetric[mt]}
              />
            ))}

          {labMetricNames.length > 0 && (
            <>
              <h2 className="history-section-title">Additional Blood Tests</h2>

              <div className="metric-selector">
                {labMetricNames.map((name) => (
                  <label key={name} className="metric-checkbox">
                    <input
                      type="checkbox"
                      checked={selectedLabMetrics.has(name)}
                      onChange={() => toggleLabMetric(name)}
                    />
                    <span
                      className="metric-color-dot"
                      style={{ background: labColorMap[name] }}
                    />
                    {labSeries[name].label}
                  </label>
                ))}
              </div>

              {labMetricNames
                .filter((name) => selectedLabMetrics.has(name))
                .map((name) => {
                  const { units } = labSeries[name];
                  // One line through values in different units would be a false trend (US-21 AC3a).
                  if (units.length > 1) return <MixedUnitsNote key={name} label={labSeries[name].label} units={units} />;
                  const [unit] = units;
                  return (
                    <TimeSeriesChart
                      key={name}
                      title={labSeries[name].label}
                      data={labChartData[name]}
                      unit={unit}
                      color={labColorMap[name]}
                    />
                  );
                })}
            </>
          )}
        </>
      )}
    </div>
  );
}
