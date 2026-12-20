// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
const { charts } = vi.hoisted(() => ({ charts: [] as any[] }));
vi.mock('chart.js', () => ({
  Chart: class { static register() {} constructor(_canvas: unknown, config: unknown) { charts.push(config); } destroy() {} update() {} },
  LineController: {}, LineElement: {}, PointElement: {}, LinearScale: {}, TimeScale: {}, Tooltip: {}, Filler: {},
}));
vi.mock('chartjs-adapter-date-fns', () => ({}));
import { TimeSeriesChart } from './HistoryPanel';
afterEach(() => { cleanup(); charts.length = 0; vi.unstubAllGlobals(); });

it.each([true, false])('US-06 AC4a chart animation follows reduced motion %s', reduced => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query === '(prefers-reduced-motion: reduce)' }));
  render(<TimeSeriesChart title="Weight" unit="kg" color="#000" data={[{ x: 1, y: 70 }]}/>);
  expect(charts[0].options.animation).toBe(reduced ? false : undefined);
});

it.each([
  ['ng/mL', [30, 300], 0], ['mmol/L', [0.5, 5], 1], ['ng/mL', [0, 301], 0],
  ['kg', [72.5, 72.5], 1], ['mmHg', [80, 120], 0],
  ['mmHg', [124, 131], 0], ['mmHg', [80, 82], 0], ['kg', [72], 0],
  ['mmol/L', [2.9, 3], 1],
  ['kg', [72.1, 72.2], 1], ['mmol/L', [1.23, 1.28], 2],
] as const)('AC62 %s readings %j have nice distinct ticks within reading precision', async (unit, values, places) => {
  render(<TimeSeriesChart title="History" unit={unit} color="#000000" data={values.map((y, x) => ({ x, y }))}/>);
  await waitFor(() => expect(charts.length).toBeGreaterThan(0));
  const { min, max, ticks } = charts.at(-1).options.scales.y;
  expect(min).toBeLessThanOrEqual(Math.min(...values));
  expect(max).toBeGreaterThanOrEqual(Math.max(...values));
  expect(min).toBeGreaterThanOrEqual(0);
  expect(ticks.autoSkip).toBe(false);
  expect(ticks.count).toBeGreaterThanOrEqual(4);
  expect(ticks.count).toBeLessThanOrEqual(6);
  const step = (max - min) / (ticks.count - 1);
  expect([1, 2, 2.5, 5]).toContain(+step.toExponential(8).split('e')[0]);
  const labels = Array.from({ length: ticks.count }, (_, i) => ticks.callback(min + i * step));
  expect(new Set(labels).size).toBe(ticks.count);
  const decimals = labels[0].split('.')[1]?.length ?? 0;
  expect(decimals).toBeLessThanOrEqual(places);
  labels.forEach((label, i) => expect(label).toBe((min + i * step).toFixed(decimals)));
});
