// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { TimeSeriesChart } from './HistoryPanel';

interface Axis {
  ticks: { font: { size: number } };
  afterBuildTicks(scale: { width: number; ticks: { value: number }[] }): void;
}
interface Config {
  data: { datasets: { clip: number; pointRadius: number }[] };
  options: { scales: { x: Axis; y: Axis } };
}
const charts = vi.hoisted(() => [] as Config[]);
vi.mock('chart.js', () => ({
  Chart: class {
    static register() {}
    constructor(_canvas: unknown, config: Config) { charts.push(config); }
    destroy() {}
    update() {}
  },
  LineController: {}, LineElement: {}, PointElement: {}, LinearScale: {}, TimeScale: {}, Tooltip: {}, Filler: {},
}));
vi.mock('chartjs-plugin-annotation', () => ({ default: {} }));
vi.mock('chartjs-adapter-date-fns', () => ({}));
afterEach(() => { cleanup(); charts.length = 0; });

it.each([[0, 100], [0, 1, 2, 50, 99, 100]])('US-62 AC62 uses observation dates and keeps the endpoints, from day %i', (...days: number[]) => {
  const data = days.map(day => ({ x: day * 86400000, y: 80 }));
  render(<TimeSeriesChart data={data} title="Weight" color="#00a38b" unit="kg"/>);
  const { options, data: plotted } = charts[0];
  for (const axis of Object.values(options.scales)) expect(axis.ticks.font.size).toBe(13);
  for (const series of plotted.datasets) expect(series.clip).toBeGreaterThan(series.pointRadius);
  const ticks = (width: number) => {
    const scale = { width, ticks: [] as { value: number }[] };
    options.scales.x.afterBuildTicks(scale);
    return scale.ticks.map(tick => tick.value / 86400000);
  };
  expect(ticks(180)).toEqual([0, 100]);
  expect(ticks(310)).toEqual(days.length === 2 ? days : [0, 50, 100]);
});
