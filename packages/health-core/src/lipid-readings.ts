import { limitOf } from './lab-limits';
import { buildMeasurementHistory, isCalendarDay, type MeasurementHistoryMap } from './measurement-history';
import { nonHdlCholesterol } from './plan-measures';
import type { HealthInputs } from './types';
import { inRange } from './validation';

const lipidMetrics = ['total_cholesterol', 'hdl', 'ldl', 'apob'];

type Row = Parameters<typeof buildMeasurementHistory>[0][number] & { status?: string };
export function lipidHistory(rows: readonly Row[]) {
  return buildMeasurementHistory(rows.filter(r => lipidMetrics.includes(r.metricType) && (r.status ?? 'active') === 'active'), Infinity);
}

export function lipidReadings(inputs: Partial<HealthInputs>, history: MeasurementHistoryMap) {
  const total = history.total_cholesterol?.at(-1);
  const hdl = total && isCalendarDay(total.date) ? history.hdl?.filter(p => p.date === total.date).at(-1) : undefined;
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
