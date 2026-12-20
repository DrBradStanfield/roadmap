// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createCoreRow, currentValueRows } from '@roadmap/health-core/blood-tests';
import { ValuePage } from './ValuePage';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import { localDay } from '@roadmap/health-core/merge';
import { metricHistory } from '../../../ios/engine/my-data-forms';
import { trackProductEvent } from '../lib/server-api';
import { formatShortDate } from '../lib/constants';
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));

import { fireEvent, cleanup, render, waitFor } from '@testing-library/react';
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

it.each(['ldl', 'apob', 'total_cholesterol', 'weight', 'triglycerides', 'hba1c', 'psa', 'hdl'] as const)(
  'US-06 AC4 %s draws and lists the engine’s recorded changes once per opening', async metric => {
    vi.mocked(trackProductEvent).mockClear();
    const now = '2026-09-01T00:00:00Z';
    const file = createEmptyFile({ deviceId: 'test', now });
    const start = { id: '__proto__', drugName: 'atorvastatin', medicationKey: 'statin', changeType: 'started' as const,
      updatedAt: '2026-07-01T00:00:00Z', doseValue: 20, doseUnit: 'mg' };
    file.medicationHistory.push(start, { ...start, id: 'constructor', changeType: 'dose_changed', doseValue: 40 },
      { ...start, id: 'other', drugName: 'yes', medicationKey: 'glp1', doseValue: null });
    for (const [i, day] of ['2026-06-01', '2026-08-01'].entries()) {
      const reading = { id: day, value: 3 + i, recordedAt: day, createdAt: day };
      if (metric === 'weight') file.measurements.push({ ...reading, metricType: metric, source: 'manual',
        status: 'active', externalId: null, correctsId: null });
      else file.labValues.push(createCoreRow({ ...reading, metric }));
    }
    const history = currentValueRows(file);
    const view = render(<ValuePage subject={{ kind: 'core', metric }} history={history} medicationHistory={file.medicationHistory}
      tiles={[]} labValues={[]} ctx={{ unitOf: () => 'si' }} onOpen={vi.fn()} onSave={vi.fn()} onClose={vi.fn()} dirtyRef={{ current: false }}/>);
    await waitFor(() => expect(charts).toHaveLength(1));
    const lines = charts[0].options.plugins.annotation?.annotations ?? {};
    const buttons = [...view.container.querySelectorAll('.metric-chart-events button')];
    const expected = metricHistory(file, metric, now).markers ?? [];
    expect(Object.keys(lines)).toEqual(expected.map(m => 'med_' + m.id));
    expect(buttons.map((button, i) => {
      const pin = lines['med_' + expected[i].id];
      expect(pin.xMin).toBe(pin.xMax);
      expect(button.textContent).toBe(formatShortDate(pin.xMin) + ': ' + expected[i].label);
      return localDay(new Date(pin.xMin));
    })).toEqual(expected.map(m => m.day));
    if (metric === 'ldl') {
      expect(buttons[0].textContent).toContain('Recorded start: Atorvastatin 20mg');
      fireEvent.focus(buttons[0]);
      expect(lines.med___proto__.label.display).toBe(true);
      fireEvent.click(buttons[1]);
      expect(lines.med___proto__.label.display).toBe(false);
      expect(lines.med_constructor.label.display).toBe(true);
      expect(charts).toHaveLength(1);
    }
    expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'medication_history_viewed'))
      .toEqual(expected.length ? [['medication_history_viewed']] : []);
  });

it('US-77 AC47 one plotted day lists the change without a chart or a pin control', async () => {
  vi.mocked(trackProductEvent).mockClear();
  const view = render(<ValuePage subject={{ kind: 'core', metric: 'weight' }}
    history={[{ id: 'one', metricType: 'weight', value: 78, recordedAt: '2026-01-01', createdAt: '2026-01-01' }]}
    medicationHistory={[{ id: 'change', medicationKey: 'glp1', drugName: 'yes', changeType: 'stopped',
      updatedAt: '2026-08-01', doseValue: null, doseUnit: null }]}
    tiles={[]} labValues={[]} ctx={{ unitOf: () => 'si' }} onOpen={vi.fn()} onSave={vi.fn()} onClose={vi.fn()} dirtyRef={{ current: false }}/>);
  const list = await view.findByRole('list', { name: /recorded medication changes/ });
  expect(list.textContent).toContain('Recorded stop: Glp1');
  expect(list.querySelector('button')).toBeNull();
  expect(charts).toHaveLength(0);
  expect(trackProductEvent).toHaveBeenCalledWith('medication_history_viewed');
});
