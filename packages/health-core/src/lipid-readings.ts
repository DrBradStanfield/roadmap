import { limitOf } from './lab-limits';
import { buildMeasurementHistory, latestActivePerMetric, newestCholesterolPair, type MeasurementHistoryMap } from './measurement-history';
import { nonHdlCholesterol } from './plan-measures';
import type { HealthInputs } from './types';
import { inRange } from './validation';

const lipidMetrics = ['total_cholesterol', 'hdl', 'ldl', 'apob'];

type Row = Parameters<typeof buildMeasurementHistory>[0][number] & { status?: string };
export function lipidHistory(rows: readonly Row[]) {
  return buildMeasurementHistory(rows.filter(r => lipidMetrics.includes(r.metricType) && (r.status ?? 'active') === 'active'), Infinity);
}

// The storefront mirror keeps the current rows first for mergeLongitudinalInputs.
export function withCholesterolPair<T extends Row & { id: string; recordedAt: string }>(latest: T[], rows: readonly T[]) {
  const pair = newestCholesterolPair(lipidHistory(rows));
  if (!pair) return latest;
  const matches = latestActivePerMetric(rows.filter(r => (r.metricType === 'hdl' || r.metricType === 'total_cholesterol')
    && r.recordedAt.slice(0, 10) === pair.hdl.date));
  return [...latest, ...matches.filter(r => !latest.some(m => m.id === r.id))];
}

export function lipidReadings(inputs: Partial<HealthInputs>, history: MeasurementHistoryMap) {
  const pair = newestCholesterolPair(history);
  const total = pair?.total_cholesterol;
  const hdl = pair?.hdl;
  const nonHdl = total && hdl && inRange('totalCholesterol', total.value) && inRange('hdlC', hdl.value)
    ? nonHdlCholesterol(total, hdl) : undefined;
  const markerDay = inputs.apoB !== undefined ? history.apob?.at(-1)?.date : nonHdl !== undefined ? total?.date : undefined;
  const ldlDay = history.ldl?.at(-1)?.date;
  return { nonHdl, newerLdl: !!markerDay && !!ldlDay && ldlDay > markerDay };
}

// Direct calculator callers supply one panel. Record readers always supply dated history.
export function panelNonHdl(inputs: Partial<HealthInputs>) {
  return nonHdlCholesterol(
    { value: inputs.totalCholesterol, comparator: limitOf(inputs, 'totalCholesterol')?.comparator },
    { value: inputs.hdlC, comparator: limitOf(inputs, 'hdlC')?.comparator },
  );
}
