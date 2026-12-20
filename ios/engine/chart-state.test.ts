import { expect, it } from 'vitest';
import { chartState, valueReadings } from '../../packages/health-core/src/chart-state';
import { groupLabValues } from '../../packages/health-core/src/lab-series';
import { createMeasurement, type FileLabValue } from '../../packages/health-core/src/roadmap-file';
import type { MetricHistory } from '../../packages/health-core/src/record-pressure-history';
import { NOW, nz, webPair } from './blood-pressure.test-helpers';
import { historyJson } from './entry';

const half = createMeasurement({ id: 'sys', metricType: 'systolic_bp', value: 120, recordedAt: '2026-10-19', createdAt: NOW });
const exact: FileLabValue = {
  id: 'a', metricName: 'ferritin', value: 10, unit: 'U/L', referenceLow: null, referenceHigh: null,
  recordedAt: '2026-10-18', createdAt: NOW, source: 'lab_import', status: 'active', correctsId: null,
};
const other = { ...exact, id: 'b', recordedAt: '2026-10-19' };
const labs = (row: Partial<FileLabValue>) => ({ ...nz(), labValues: [exact, { ...other, ...row }] });

const limit = { ...exact, comparator: '<' as const };
const secondLimit = { ...other, comparator: '>' as const };

it.each([
  ['pair and half', { ...nz(), measurements: [...webPair(120, 80).measurements, half] }, 'single', 2],
  ['one half day', { ...nz(), measurements: [half] }, 'empty', 1],
  ['two half days', { ...nz(), measurements: [half, { ...half, id: 'sys2', recordedAt: exact.recordedAt }] }, 'empty', 2],
  ['exact and limit on another day', labs(secondLimit), 'chart', 2],
  ['one limit day', { ...nz(), labValues: [limit] }, 'single', 1],
  ['two limit days', { ...nz(), labValues: [limit, secondLimit] }, 'chart', 2],
  ['same day', labs({ recordedAt: exact.recordedAt + 'T12:00:00Z' }), 'single', 1],
  ['entered in error', labs({ status: 'entered-in-error' }), 'single', 1],
  ['mixed on one day', labs({ recordedAt: exact.recordedAt + 'T12:00:00Z', unit: 'mmol/L' }), 'empty', 0],
  ['two days', labs({}), 'chart', 2],
] as const)('US-77 AC47 web and historyJson agree for %s', (_, file, kind, days) => {
  const [lab] = groupLabValues([...file.labValues]).flatMap(g => g.series);
  const metric = lab?.seriesKey ?? 'blood_pressure';
  const state = chartState(valueReadings(lab ?? file.measurements, metric), metric, lab?.mixedUnits);
  expect(state.kind).toBe(kind);
  const phone: MetricHistory & { singleReadingLine?: string } =
    JSON.parse(historyJson(JSON.stringify(file), metric, NOW, 'phone', '{}', lab ? 'lab' : undefined));
  // ios/HealthRoadmap/MyData/MetricChart.swift, ChartPoint.points: even one pressure half makes a point.
  const plotted = new Set(phone.unitsNote != null ? [] : phone.rows.filter(r => r.status === 'active' &&
    (phone.metric === 'blood_pressure' ? r.systolicValue != null || r.diastolicValue != null
      : r.number != null || r.bound != null)).map(r => r.day));
  expect(plotted.size).toBe(days);
  expect(phone.singleReadingLine).toBe(kind === 'single' || (kind === 'empty' && days > 0)
    ? `A trend shows once there is another ${lab ? 'value' : 'reading'}.` : undefined);
  expect(state.kind === 'chart').toBe(plotted.size > 0 && phone.singleReadingLine == null);
  if (plotted.size && phone.singleReadingLine == null) expect(plotted.size).toBeGreaterThanOrEqual(2);
});
