import { expect, it } from 'vitest';
import { chartState, valueReadings } from '../src/chart-state';

it('AC47 counts distinct reading days and names a pressure reading', () => {
  const day = { day: '2026-12-01' };
  expect(chartState([], 'weight')).toEqual({ kind: 'empty' });
  expect(chartState([day, day], 'blood_pressure')).toEqual({ kind: 'single', line: 'A trend shows once there is another reading.' });
  expect(chartState([day], 'weight')).toEqual({ kind: 'single', line: 'A trend shows once there is another value.' });
  expect(chartState([day, { day: '2026-12-02' }], 'weight')).toEqual({ kind: 'chart' });
});

const exact = { id: 'a', metricType: 'weight', recordedAt: '2026-12-01', value: 70 };
const other = { ...exact, id: 'b', recordedAt: '2026-12-02' };
const limit = { ...exact, comparator: '<' };
const secondLimit = { ...other, comparator: '>' };
const half = { ...exact, metricType: 'systolic_bp', value: 138 };
const sys = { ...half, id: 's', recordedAt: other.recordedAt };
const dia = { ...sys, id: 'd', metricType: 'diastolic_bp', value: 80 };

it.each([
  ['pair and half', [half, sys, dia], 'single'],
  ['one half day', [half], 'empty'],
  ['two half days', [half, sys], 'empty'],
  ['exact and limit on another day', [exact, secondLimit], 'chart'],
  ['one limit day', [limit], 'single'],
  ['two limit days', [limit, secondLimit], 'chart'],
  ['same day', [exact, { ...other, recordedAt: exact.recordedAt }], 'single'],
  ['entered in error', [exact, { ...other, status: 'entered-in-error' }], 'single'],
  ['mixed on one day', [exact, { ...other, recordedAt: exact.recordedAt }], 'empty', true],
  ['two days', [exact, other], 'chart'],
] as const)('US-77 AC47 counts plotted days for %s', (_, rows, kind, mixed?: boolean) => {
  const metric = rows[0].metricType === 'weight' ? 'weight' : 'blood_pressure';
  const readings = valueReadings(rows, metric);
  expect(chartState(readings, metric, mixed).kind).toBe(kind);
  if (!readings.length) expect(chartState(readings, metric, mixed, true)).toEqual({
    kind: 'empty', line: 'A trend shows once there is another reading.',
  });
});
