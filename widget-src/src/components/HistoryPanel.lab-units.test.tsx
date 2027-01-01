// @vitest-environment jsdom
/**
 * US-21 AC3a: the value page never draws one line through an additional
 * test's values that were reported in different units. Such a test shows the
 * same "Units vary between reports" note the results table shows, and no line.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import type { DrawnChart } from '../testing/drawn-chart';
const { charts } = vi.hoisted(() => ({ charts: [] as DrawnChart[] }));
vi.mock('chart.js', () => ({
  Chart: class { static register() {} constructor(_canvas: unknown, config: DrawnChart) { charts.push(config); } destroy() {} },
  LineController: {}, LineElement: {}, PointElement: {}, LinearScale: {}, TimeScale: {}, Tooltip: {}, Filler: {},
}));
vi.mock('chartjs-adapter-date-fns', () => ({}));
// Synthetic values. "Zonulin", "Calprotectin", "Elastase" and "Hyaluronan" are off the lab catalogue, so
// they keep the unit they were reported in.
import { ValuePage } from './ValuePage';
import { labSlotKey } from '@roadmap/health-core/lab-catalog';
const rows = [
  { id: 'z1', metricName: 'Zonulin', value: 75, unit: 'nmol/L', recordedAt: '2026-03-01' },
  { id: 'z2', metricName: 'Zonulin', value: 30, unit: 'ng/mL', recordedAt: '2026-09-01' },
  { id: 'c1', metricName: 'Calprotectin', value: 40, unit: 'ug/g', recordedAt: '2026-03-01' },
  { id: 'c2', metricName: 'Calprotectin', value: 55, unit: 'µg/g', recordedAt: '2026-09-01' },
  { id: 'e1', metricName: 'Elastase', value: 210, unit: 'µg/g', recordedAt: '2026-03-01' },
  { id: 'e2', metricName: 'Elastase', value: 190, unit: 'µg/g', recordedAt: '2026-09-01' },
  { id: 'h1', metricName: 'Hyaluronan', value: 12, unit: '', recordedAt: '2026-03-01' },
  { id: 'h2', metricName: 'Hyaluronan', value: 14, unit: 'mg/L', recordedAt: '2026-09-01' },
].map(row => ({ ...row, referenceLow: null, referenceHigh: null, source: 'lab_import', createdAt: row.recordedAt }));
afterEach(() => { cleanup(); charts.length = 0; });

function page(name: string, labValues = rows) {
  return render(<ValuePage tiles={[]} onOpen={vi.fn()} subject={{ kind: 'lab', seriesKey: labSlotKey(name) }}
    history={[]} labValues={labValues} ctx={{ unitOf: () => 'si' }} onSave={vi.fn()} onClose={vi.fn()} dirtyRef={{ current: false }}/>);
}

describe('US-21 AC3a value page units', () => {
  it.each([['Zonulin', '(nmol/L, ng/mL)'], ['Hyaluronan', '(no unit, mg/L)']])('lists each unit without a line for %s', async (name, units) => {
    const view = page(name);
    await waitFor(() => expect(view.container.querySelector('.history-note')?.textContent).toContain(units));
    expect(view.container.querySelector('canvas')).toBeNull();
    expect(charts).toHaveLength(0);
  });

  it.each([['Calprotectin', [40, 55]], ['Elastase', [210, 190]]] as const)('charts one displayed unit for %s', async (name, values) => {
    page(name);
    await waitFor(() => expect(charts.length).toBeGreaterThan(0));
    const chart = charts.at(-1)!;
    expect(chart.data.datasets[0].data.map((p: { y: number }) => p.y)).toEqual(values);
    expect(chart.options.scales.y.title.text).toBe('µg/g');
  });
});

it.each(['constructor', '__proto__', 'toString'])('US-21 AC3d charts a test named %s', async name => {
  const values = rows.slice(4, 6).map(row => ({ ...row, metricName: name }));
  const view = page(name, values);
  await waitFor(() => expect(charts).toHaveLength(1));
  expect(view.container.querySelectorAll('.md-history-row')).toHaveLength(2);
});

it.each([50, 51, 101])('US-07 charts and lists all %i local measurements once', async count => {
  const history = Array.from({ length: count }, (_, index) => {
    const recordedAt = new Date(Date.UTC(2026, 0, index + 1)).toISOString();
    return { id: String(index), metricType: 'weight' as const, value: 70 + index / 10, recordedAt, createdAt: recordedAt };
  });
  const view = render(<ValuePage tiles={[]} onOpen={vi.fn()} subject={{ kind: 'core', metric: 'weight' }}
    history={history} labValues={[]} ctx={{ unitOf: () => 'si' }} onSave={vi.fn()} onClose={vi.fn()} dirtyRef={{ current: false }}/>);
  await waitFor(() => expect(charts.at(-1)?.data.datasets[0].data).toHaveLength(count));
  expect(view.container.querySelectorAll('.md-history-row')).toHaveLength(count);
});
