// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createCoreRow, currentValueRows } from '@roadmap/health-core/blood-tests';
import { AppleHistory } from './AppleHealth';
import { appleHealthCards } from '@roadmap/health-core/apple-health-view';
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
      { ...start, id: 'other', drugName: 'yes', medicationKey: 'glp1', doseValue: null },
      { ...start, id: 'stop', drugName: 'none', medicationKey: 'glp1', changeType: 'stopped', updatedAt: '2026-07-15', doseValue: null });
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
    if (metric === 'weight') {
      const list = view.getByRole('list', { name: /recorded medication changes/ });
      expect(list.textContent).toContain('Recorded stop: GLP-1');
      expect(expected.find(marker => marker.id === 'stop')?.label).toBe('Recorded stop: GLP-1');
    }
    expect(Object.keys(lines)).toEqual(expected.map(m => 'med_' + m.id));
    expect(buttons.map((button, i) => {
      const pin = lines['med_' + expected[i].id];
      expect(pin.xMin).toBe(pin.xMax);
      expect(button.textContent).toBe(formatShortDate(pin.xMin) + ': ' + expected[i].label);
      return localDay(new Date(pin.xMin));
    })).toEqual(expected.map(m => m.day));
    expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'medication_history_viewed'))
      .toEqual(expected.length ? [['medication_history_viewed']] : []);
  });

async function renderLdlChanges(ids: string[]) {
  const file = createEmptyFile({ deviceId: 'test', now: '2026-09-15T00:00:00Z' });
  for (const day of ['2026-09-01', '2026-09-14']) {
    file.labValues.push(createCoreRow({ id: day, metric: 'ldl', value: 3, recordedAt: day, createdAt: day }));
  }
  const rows = ids.map((id, i) => ({
    id, medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg', changeType: 'started' as const,
    updatedAt: i < ids.length - 1 ? '2026-09-07T12:00:00Z' : '2026-09-13T12:00:00Z',
  }));
  const view = render(<ValuePage subject={{ kind: 'core', metric: 'ldl' }} history={currentValueRows(file)}
    medicationHistory={rows} tiles={[]} labValues={[]} ctx={{ unitOf: () => 'si' }}
    onOpen={vi.fn()} onSave={vi.fn()} onClose={vi.fn()} dirtyRef={{ current: false }}/>);
  const buttons = await waitFor(() => {
    const entries = view.container.querySelectorAll('.metric-chart-events button');
    expect(entries).toHaveLength(ids.length);
    return entries;
  });
  const pins = Object.values(charts[0].options.plugins.annotation.annotations) as Array<{
    xMin: number; label: { display: boolean; content: string; z: number };
  }>;
  return { buttons, rows, shown: () => pins.filter(pin => pin.label.display) };
}

it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
  'US-06 AC4c selects only the number for %s by click or focus', async id => {
    vi.mocked(trackProductEvent).mockClear();
    const { buttons, shown } = await renderLdlChanges([id, 'other']);
    const numbers = () => shown().map(pin => pin.label.content);
    expect(buttons[0].textContent).toContain('Recorded start: Atorvastatin 20mg');
    expect(numbers()).toEqual([]);
    fireEvent.click(buttons[0]);
    expect(numbers()).toEqual(['1']);
    fireEvent.click(buttons[1]);
    expect(numbers()).toEqual(['2']);
    fireEvent.click(buttons[0]);
    expect(numbers()).toEqual(['1']);
    fireEvent.click(buttons[1]);
    expect(numbers()).toEqual(['2']);
    fireEvent.focus(buttons[0]);
    expect(numbers()).toEqual(['1']);
    expect(charts).toHaveLength(1);
    expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'medication_history_viewed'))
      .toEqual([['medication_history_viewed']]);
  });

it('US-06 AC4 keeps 99 simultaneous changes readable and the chosen number above other lines', async () => {
  const { buttons, rows, shown } = await renderLdlChanges(Array.from({ length: 100 }, (_, i) => `dense-${i}`));
  for (const index of [0, 8, 98, 99]) {
    fireEvent.click(buttons[index]);
    expect(shown().map(pin => [pin.xMin, pin.label.content])).toEqual([
      [Date.parse(rows[index].updatedAt), String(index + 1)],
    ]);
    expect(shown()[0].label.z).toBeGreaterThan(0);
    expect([...buttons].filter(button => button.getAttribute('aria-pressed') === 'true')).toEqual([buttons[index]]);
  }
});

it('US-77 AC47 one plotted day lists the change without a chart or a pin control', async () => {
  vi.mocked(trackProductEvent).mockClear();
  const view = render(<ValuePage subject={{ kind: 'core', metric: 'weight' }}
    history={[{ id: 'one', metricType: 'weight', value: 78, recordedAt: '2026-01-01', createdAt: '2026-01-01' }]}
    medicationHistory={[{ id: 'change', medicationKey: 'glp1', drugName: 'yes', changeType: 'stopped',
      updatedAt: '2026-08-01', doseValue: null, doseUnit: null }]}
    tiles={[]} labValues={[]} ctx={{ unitOf: () => 'si' }} onOpen={vi.fn()} onSave={vi.fn()} onClose={vi.fn()} dirtyRef={{ current: false }}/>);
  const list = await view.findByRole('list', { name: /recorded medication changes/ });
  expect(list.textContent).toContain('Recorded stop: GLP-1');
  expect(list.querySelector('button')).toBeNull();
  expect(charts).toHaveLength(0);
  expect(trackProductEvent).toHaveBeenCalledWith('medication_history_viewed');
});

it('US-81 AC8 keeps the formatted duration on a sleep chart point', () => {
  const raw = { x: 1, y: 425, text: '7 hr 5 min' };
  render(<TimeSeriesChart title="Sleep" unit="min" color="#000" data={[raw]}/>);
  expect(charts[0].options.plugins.tooltip.callbacks.label({ raw, parsed: raw })).toBe(raw.text);
});

function sleepHistory(count: number) {
  vi.stubGlobal('scrollTo', vi.fn());
  const at = '2026-01-01T00:00:00Z';
  const days = Object.fromEntries(Array.from({ length: count }, (_, i) => [
    new Date(Date.UTC(2015, 0, i + 1)).toISOString().slice(0, 10),
    { at, g: 1, w: 'A', n: i, sleep: { asleep: 420 + i % 60, start: at, end: at } },
  ]));
  const [card] = appleHealthCards(days, null, new Date(at));
  return render(<AppleHistory card={card} close={vi.fn()}/>);
}

it('US-81 AC8 plots sleep in hours and keeps the tooltip', async () => {
  sleepHistory(2);
  await waitFor(() => expect(charts.length).toBeGreaterThan(0));
  const { data, options } = charts.at(-1);
  expect(options.scales.y.title.text).toBe('hours');
  const raw = data.datasets[0].data[1];
  expect(raw.y).toBeCloseTo(421 / 60);
  expect(options.plugins.tooltip.callbacks.label({ raw })).toBe('7 hr 1 min');
});

it('US-81 AC8 limits history and expands the list alone', async () => {
  const view = sleepHistory(3650);
  await waitFor(() => expect(charts.length).toBeGreaterThan(0));
  const rows = () => view.container.querySelectorAll('.md-history-row');
  expect(rows()).toHaveLength(90);
  expect(rows()[0].textContent).toContain('7 hr 49 min');
  fireEvent.click(view.getByRole('button', { name: /^Show all/ }));
  expect(rows()).toHaveLength(3650);
  const points = charts.at(-1).data.datasets[0].data;
  expect(points).toHaveLength(365);
  expect(points.at(-1).text).toBe('7 hr 49 min');
});

it.each([40, 41])('US-81 AC8 Apple chart dots at %i readings', async count => {
  sleepHistory(count);
  await waitFor(() => expect(charts.length).toBeGreaterThan(0));
  const line = charts.at(-1).data.datasets[0];
  expect(line.pointRadius).toBe(count > 40 ? 0 : 4);
  expect(line.pointHoverRadius).toBe(7);
  if (count > 40) expect(line.pointHitRadius).toBeGreaterThanOrEqual(5);
  render(<TimeSeriesChart title="Weight" unit="kg" color="black" data={line.data}/>);
  expect(charts.at(-1).data.datasets[0].pointRadius).toBe(4);
});
