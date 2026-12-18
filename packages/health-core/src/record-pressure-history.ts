// Read systolic and diastolic rows back as pairs for the iPhone engine today
// and the web next (US-25 AC17). Keep earlier readings and corrections in the history.
import type { FileMeasurement, RoadmapFile } from './roadmap-file';
import { slotKey } from './record-edit-rules';
import { slotKeeps } from './merge-rows';
import { currentPressure } from './day-readings';
import { BLOOD_PRESSURE_LABEL } from './mappings';
import { isActive } from './blood-tests';
import { formatDisplayValue } from './units-display';
import { formatValue } from './lab-limits';
import { comparatorOf } from './lab-limits';

/** One row of a metric's history, newest first. */
export interface HistoryRow {
  id: string;
  value: string;
  /** YYYY-MM-DD */
  day: string;
  status: 'active' | 'entered-in-error';
  /** The value the plan uses now. */
  current: boolean;
  /** This row corrected an earlier one. */
  correction: boolean;
  /** A blood pressure's halves, a dash's place null (record-pressure-history.ts). */
  systolic?: string | null;
  diastolic?: string | null;
  /** A blood pressure's half printed as a limit, as read ("< 125"); absent for an exact half
   *  (US-12 AC20a, #922). The chart draws that half hollow, out of its line. */
  systolicLimit?: string;
  diastolicLimit?: string;
  /** A blood pressure's halves as stored, unrounded; absent for a missing half (US-03 AC14). */
  systolicValue?: number;
  diastolicValue?: number;
  /** A blood pressure's active row ids, which a replace sends back as `seenIds`. */
  pairIds?: string[];
  /** A lab result printed as a limit (US-12 AC20): its bound in the row's unit, where the
   *  chart plots it, hollow and out of the line. `value` then reads "> 60". Absent otherwise. */
  bound?: number;
  /** A lab test's row: the unit it was reported in, as displayed (US-25 AC25). */
  unit?: string;
  /** The unrounded chart value in the displayed unit. A limit carries bound instead. */
  number?: number;
}

export interface MetricHistory {
  metric: string; label: string; unit: string; rows: HistoryRow[];
  /** The plan set the current value aside (outside the range it accepts), so it is not used (Codex R2). */
  excluded: boolean;
  /** The recorded medication changes this metric's chart marks, oldest first, as the web's
   *  chart does (health-core's medicationAnnotations). `metricHistory` always sends it. */
  markers: MedicationMarker[];
  /** A lab test reported in more than one unit: why the page draws no chart, in the web's words
   *  (`mixedUnitsNote`, US-21 AC3a). Absent otherwise. */
  unitsNote?: string;
  /** The waist-to-height series only: the row's trend, oldest first, health-core's recentTrend as the web draws it (US-62 AC43). */
  trend?: number[];
}

/** One recorded medication change on a metric page. */
export interface MedicationMarker {
  id: string;
  /** YYYY-MM-DD: the phone's own day of the recorded time, as the web plots it in the reader's. */
  day: string;
  /** "Recorded start: Atorvastatin 20mg" */
  label: string;
}

/** The phone's name for the pair; no row carries it. */
export const BLOOD_PRESSURE = 'blood_pressure';
export const HALVES = ['systolic_bp', 'diastolic_bp'] as const;
export const UNIT = 'mmHg';
/** Rows this close together can be one write: the web stamps each half with its own clock. */
const WRITE_MS = 5_000;

/**
 * Every blood pressure, newest day first. Each day is replayed (orchestrator,
 * 2026-10-22): its rows, both halves, active or not, in write order, grouped
 * into writes (`writes`); each write sets its halves on the pair and leaves a
 * snapshot. The day's pair now is shown active; every other snapshot is struck,
 * newest first. A row merge set aside (entered in error, no correction naming
 * it) shows over the pair as it stood but never changes it, so a lost write
 * cannot leak into the pair later writes build on. A half not yet written is a dash.
 */
export function pressureHistory(file: RoadmapFile, excludedFields: readonly string[]): Omit<MetricHistory, 'markers'> {
  const rows = file.measurements.filter((row) => (HALVES as readonly string[]).includes(row.metricType));
  // The reading the plan counts (US-07 AC30): the newest complete day's two rows.
  const reading = currentPressure(rows);
  const current = new Set(reading ? [reading.sys.id, reading.dia.id] : []);
  // One pass each, not one per day: a filter per day was quadratic, 17 s for ten years
  // of daily readings on an iPhone 15 Pro Max.
  const byDay = new Map<string, FileMeasurement[]>();
  const kept = new Map<string, FileMeasurement>();
  for (const row of rows) {
    const day = row.recordedAt.slice(0, 10);
    const onDay = byDay.get(day);
    if (onDay) onDay.push(row);
    else byDay.set(day, [row]);
    const slot = slotKey('measurement', row.metricType, row.recordedAt);
    if (isActive(row)) kept.set(slot, slotKeeps(kept.get(slot), row));
  }
  const pairs: HistoryRow[] = [];
  for (const day of [...byDay.keys()].sort().reverse()) {
    const onDay = byDay.get(day)!;
    const named = new Set(onDay.map((row) => row.correctsId));
    const lost = (row: FileMeasurement) => !isActive(row) && !named.has(row.id);
    let state: Partial<Record<string, FileMeasurement>> = {};
    let stateAt = -1;
    const snapshots: Array<{ id: string; sys?: FileMeasurement; dia?: FileMeasurement; rows: FileMeasurement[] }> = [];
    for (const write of writes(onDay)) {
      const afterWrite = { ...state, ...Object.fromEntries(write.map((row) => [row.metricType, row])) };
      const before = snapshots.at(-1);
      const same = before && before.sys?.value === afterWrite.systolic_bp?.value && before.dia?.value === afterWrite.diastolic_bp?.value;
      // Nothing new: the same values again, written only by rows now set aside.
      if (same && write.every((row) => !isActive(row))) continue;
      snapshots.push({ id: write.map((row) => row.id).join('+'), sys: afterWrite.systolic_bp, dia: afterWrite.diastolic_bp, rows: write });
      if (!write.every(lost)) {
        state = afterWrite;
        stateAt = snapshots.length - 1;
      }
    }
    // The pair now: the engine's own slot lookup, the ids a replace must send back (re-check R4).
    // findActiveInSlot's answer (the row merge keeps, US-07 AC30), from the index above.
    const held = HALVES.flatMap((metric) => kept.get(slotKey('measurement', metric, day)) ?? []);
    const shownRow = (index: number): HistoryRow => {
      const now = held.length > 0 && index === stateAt;
      const snapshot = snapshots[index];
      return {
        ...pair(snapshot.sys, snapshot.dia, now ? 'active' : 'entered-in-error', now && [snapshot.sys, snapshot.dia].some((row) => !!row && current.has(row.id))),
        id: `${day}:${snapshot.id}`, day, correction: snapshot.rows.some((row) => !!row.correctsId),
        ...(now ? { pairIds: held.map((row) => row.id) } : null),
      };
    };
    // The pair now first, then the struck snapshots newest first.
    const newestFirst = snapshots.map((_, index) => shownRow(index)).reverse();
    pairs.push(...newestFirst.filter((row) => row.status === 'active'), ...newestFirst.filter((row) => row.status !== 'active'));
  }
  return {
    metric: BLOOD_PRESSURE,
    label: BLOOD_PRESSURE_LABEL,
    unit: UNIT,
    excluded: excludedFields.includes('systolicBp') || excludedFields.includes('diastolicBp'),
    rows: pairs,
  };
}

const createdAt = (row: FileMeasurement) => String(row.createdAt ?? '');

/**
 * The day's rows in write order, grouped into writes. Order: `createdAt`; at a tie,
 * a correction after the row it names (by its depth in the day's chain), then id.
 * A row joins the open write when its half is not there yet, it is within 5 s of
 * the write's first row, and it does not correct a row in the write.
 */
function writes(onDay: FileMeasurement[]): FileMeasurement[][] {
  const byId = new Map(onDay.map((row) => [row.id, row]));
  const depth = (row: FileMeasurement, seen = 0): number => {
    const target = row.correctsId ? byId.get(row.correctsId) : undefined;
    return target && seen < onDay.length ? 1 + depth(target, seen + 1) : 0;
  };
  const ordered = [...onDay].sort((a, b) => createdAt(a).localeCompare(createdAt(b)) || depth(a) - depth(b) || a.id.localeCompare(b.id));
  const found: FileMeasurement[][] = [];
  for (const row of ordered) {
    const open = found.at(-1);
    const joins = open
      && !open.some((r) => r.metricType === row.metricType)
      && Date.parse(createdAt(row)) - Date.parse(createdAt(open[0])) <= WRITE_MS
      && !open.some((r) => r.id === row.correctsId);
    if (joins) open.push(row);
    else found.push([row]);
  }
  return found;
}

function pair(sys: FileMeasurement | undefined, dia: FileMeasurement | undefined, status: HistoryRow['status'], isCurrent: boolean):
  Omit<HistoryRow, 'id' | 'day' | 'correction'> {
  const systolic = sys ? formatDisplayValue('systolic_bp', sys.value, 'si') : null;
  const diastolic = dia ? formatDisplayValue('diastolic_bp', dia.value, 'si') : null;
  // The pair as read: a half printed as a limit with its symbol, "< 125/78" (US-12 AC20).
  const shown = (row: FileMeasurement | undefined, metric: 'systolic_bp' | 'diastolic_bp') => row ? formatValue(metric, row.value, 'si', comparatorOf(row).comparator) : '–';
  // A half printed as a limit, as read ("< 125"): the chart draws it hollow, off its line (US-12 AC20a, #922).
  const limit = (row: FileMeasurement | undefined, metric: 'systolic_bp' | 'diastolic_bp') =>
    row && comparatorOf(row).comparator ? shown(row, metric) : undefined;
  const systolicLimit = limit(sys, 'systolic_bp');
  const diastolicLimit = limit(dia, 'diastolic_bp');
  return {
    value: `${shown(sys, 'systolic_bp')}/${shown(dia, 'diastolic_bp')}`, systolic, diastolic, status, current: isCurrent,
    // As stored, for a correction that leaves a half as printed (US-03 AC14): 128.4 is printed "128".
    ...(sys ? { systolicValue: sys.value } : null), ...(dia ? { diastolicValue: dia.value } : null),
    ...(systolicLimit ? { systolicLimit } : null), ...(diastolicLimit ? { diastolicLimit } : null),
  };
}
