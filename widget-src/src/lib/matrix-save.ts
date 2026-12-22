import { pressureInverted } from '@roadmap/health-core/validation';
import { activeBySlot as activeRowIndex, slotOf } from '@roadmap/health-core/day-readings';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { MetricType } from '@roadmap/health-core/units';
import { restatesHeld, type CellUnit } from './blood-test-cell';
import type { CorrectStatus } from '../storage/roadmap-store';

export interface SaveTask {
  date: string; // yyyy-mm-dd
  values: Record<string, number>; // metricType → SI value
  /** Use the row shown when typing began, or null/omitted for an empty slot.
   * A mismatch refuses the whole cell, including both pressure values. */
  expected: Record<string, string | null>;
  /** Unit typed in. Use the cell's own unit for Lp(a). */
  unit: CellUnit;
}

/** `newValue` is in the stored unit. */
export type CorrectFn = (id: string, newValue: number, erase: string) => Promise<CorrectStatus>;

// Keep only refused values and their reasons, keyed by slotOf(date, metric).
export type Refused = Map<string, Exclude<CorrectStatus, 'ok'>>;

export { activeRowIndex, slotOf };

/** `history` must be the store's current rows, never the page's copy. */
export async function routeTasksToSaves(
  tasks: SaveTask[],
  history: ApiMeasurement[],
  onInsert: (date: string, metric: string, value: number) => Promise<CorrectStatus>,
  onCorrect: (id: string, newValue: number) => Promise<CorrectStatus>,
  onInsertPair: (date: string, systolic: number, diastolic: number) => Promise<CorrectStatus>,
): Promise<Refused> {
  const index = activeRowIndex(history);
  // Never send two cells for one slot. The later one replaces the earlier one.
  const slots = new Map<string, { task: SaveTask; metric: MetricType } | 'changed' | 'invalid'>();
  for (const task of tasks) {
    const metrics = Object.keys(task.values);
    const changed = metrics.some((metric) => (index.get(slotOf(task.date, metric))?.id ?? null) !== (task.expected[metric] ?? null));
    // Allow one half on an already-inverted day so it can be fixed one half at a time.
    const saved = (metric: string) => index.get(slotOf(task.date, metric))?.value;
    const half = (metric: string) => task.values[metric] ?? saved(metric);
    const both = 'systolic_bp' in task.values && 'diastolic_bp' in task.values;
    const inverted = metrics.some((metric) => metric.endsWith('_bp')) && pressureInverted(half('systolic_bp'), half('diastolic_bp'))
      && (both || !pressureInverted(saved('systolic_bp'), saved('diastolic_bp')));
    // Store writes must take effect synchronously in slot order.
    // Lower diastolic first to avoid inverting a valid pair.
    const heldDia = saved('diastolic_bp');
    if (heldDia !== undefined && task.values.diastolic_bp < heldDia) metrics.sort((a, b) => Number(b === 'diastolic_bp') - Number(a === 'diastolic_bp'));
    for (const metric of metrics) {
      slots.set(slotOf(task.date, metric), changed ? 'changed' : inverted && metric.endsWith('_bp') ? 'invalid' : { task, metric: metric as MetricType });
    }
  }
  const refused: Refused = new Map();
  await Promise.all([...slots].map(async ([key, slot]) => {
    if (slot === 'changed' || slot === 'invalid') { refused.set(key, slot); return; }
    const { task: { date, values, unit }, metric } = slot;
    const value = values[metric];
    const held = index.get(key);
    const diaKey = slotOf(date, 'diastolic_bp');
    const pair = metric.endsWith('_bp') && 'systolic_bp' in values && 'diastolic_bp' in values && !index.get(slotOf(date, 'systolic_bp')) && !index.get(diaKey);
    if (pair && metric === 'diastolic_bp') return;
    const status = pair ? await onInsertPair(date, values.systolic_bp, values.diastolic_bp)
      : !held ? await onInsert(date, metric, value)
      : restatesHeld(metric, value, unit, held.value) ? 'ok'
      : await onCorrect(held.id, value);
    if (status !== 'ok') refused.set(key, status);
    if (status !== 'ok' && pair) refused.set(diaKey, status);
  }));
  return refused;
}
