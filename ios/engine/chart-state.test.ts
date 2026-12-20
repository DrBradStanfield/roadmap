import { expect, it } from 'vitest';
import { chartState, valueReadings } from '../../packages/health-core/src/chart-state';
import { groupLabValues } from '../../packages/health-core/src/lab-series';
import { createMeasurement, type FileLabValue } from '../../packages/health-core/src/roadmap-file';
import { NOW, nz, webPair } from './blood-pressure.test-helpers';
import { historyJson } from './entry';

const half = createMeasurement({ id: 'sys', metricType: 'systolic_bp', value: 120, recordedAt: '2026-10-19', createdAt: NOW });
const exact: FileLabValue = {
  id: 'a', metricName: 'ferritin', value: 10, unit: 'U/L', referenceLow: null, referenceHigh: null,
  recordedAt: '2026-10-18', createdAt: NOW, source: 'lab_import', status: 'active', correctsId: null,
};
const other = { ...exact, id: 'b', recordedAt: '2026-10-19' };
const labs = (row: Partial<FileLabValue>) => ({ ...nz(), labValues: [exact, { ...other, ...row }] });

it.each([
  ['pair and half', { ...nz(), measurements: [...webPair(120, 80).measurements, half] }, 'single'],
  ['half alone', { ...nz(), measurements: [half] }, 'empty'],
  ['limit on another day', labs({ value: 5, comparator: '<' }), 'single'],
  ['same day', labs({ recordedAt: exact.recordedAt + 'T12:00:00Z' }), 'single'],
  ['entered in error', labs({ status: 'entered-in-error' }), 'single'],
  ['mixed on one day', labs({ recordedAt: exact.recordedAt + 'T12:00:00Z', unit: 'mmol/L' }), 'empty'],
  ['two days', labs({}), 'chart'],
] as const)('US-77 AC47 web and historyJson agree for %s', (_, file, kind) => {
  const [lab] = groupLabValues(file.labValues).flatMap(g => g.series);
  const metric = lab?.seriesKey ?? 'blood_pressure';
  const state = chartState(valueReadings(lab ?? file.measurements, metric), metric, lab?.mixedUnits);
  expect(state.kind).toBe(kind);
  const phone = JSON.parse(historyJson(JSON.stringify(file), metric, NOW, 'phone', '{}', lab ? 'lab' : undefined));
  expect(phone.singleReadingLine).toBe(state.kind === 'single' ? state.line : undefined);
});
