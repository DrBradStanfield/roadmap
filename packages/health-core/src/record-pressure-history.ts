import type { FileMeasurement, RoadmapFile } from './roadmap-file';
import { slotKey } from './record-edit-rules';
import { slotKeeps } from './merge-rows';
import { currentPressure } from './day-readings';
import { BLOOD_PRESSURE_LABEL } from './mappings';
import { isActive } from './blood-tests';
import { formatDisplayValue } from './units-display';
import { formatValue } from './lab-limits';
import { comparatorOf } from './lab-limits';

export interface HistoryRow {
  id: string;
  value: string;
  /** YYYY-MM-DD */
  day: string;
  status: 'active' | 'entered-in-error';
  /** For blood pressure, the newest complete day’s pair. */
  current: boolean;
  /** True when this write corrected an earlier row. */
  correction: boolean;
  /** Formatted BP halves; null when missing. */
  systolic?: string | null;
  diastolic?: string | null;
  /** A limit such as "< 125" plots hollow, off that half’s line. Absent for exact values. */
  systolicLimit?: string;
  diastolicLimit?: string;
  /** Use unrounded stored halves when a correction leaves one unchanged. Absent if missing. */
  systolicValue?: number;
  diastolicValue?: number;
  /** Active BP row ids to echo back as `seenIds` on replace. */
  pairIds?: string[];
  /** A lab limit in the row’s unit. Plot it hollow, off the line. */
  bound?: number;
  /** Lab unit as displayed. */
  unit?: string;
  /** Unrounded chart value in the displayed unit. A limit carries `bound` instead. */
  number?: number;
}

export interface MetricHistory {
  metric: string; label: string; unit: string; rows: HistoryRow[];
  /** True when the current value is outside the plan's accepted range and excluded. */
  excluded: boolean;
  /** Recorded medication changes for chart annotations, oldest first. */
  markers: MedicationMarker[];
  /** Present when a lab test has mixed units and cannot be charted. */
  unitsNote?: string;
  /** Waist-to-height trend values, oldest first. */
  trend?: number[];
}

export interface MedicationMarker {
  id: string;
  /** YYYY-MM-DD in local time. */
  day: string;
  label: string;
}

/** Synthetic metric key for paired BP; no stored row uses it. */
export const BLOOD_PRESSURE = 'blood_pressure';
export const HALVES = ['systolic_bp', 'diastolic_bp'] as const;
export const UNIT = 'mmHg';
// The web stamps each half separately. This window groups halves of one write.
const WRITE_MS = 5_000;

export function pressureHistory(file: RoadmapFile, excludedFields: readonly string[]): Omit<MetricHistory, 'markers'> {
  const rows = file.measurements.filter((row) => (HALVES as readonly string[]).includes(row.metricType));
  const reading = currentPressure(rows);
  const current = new Set(reading ? [reading.sys.id, reading.dia.id] : []);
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
      if (same && write.every((row) => !isActive(row))) continue;
      snapshots.push({ id: write.map((row) => row.id).join('+'), sys: afterWrite.systolic_bp, dia: afterWrite.diastolic_bp, rows: write });
      // A write lost entirely in merge must never feed a later pair.
      if (!write.every(lost)) {
        state = afterWrite;
        stateAt = snapshots.length - 1;
      }
    }
    const held = HALVES.flatMap((metric) => kept.get(slotKey('measurement', metric, day)) ?? []);
    const shownRow = (index: number): HistoryRow => {
      const now = held.length > 0 && index === stateAt;
      const snapshot = snapshots[index];
      const sys = now ? held.find(row => row.metricType === 'systolic_bp') : snapshot.sys;
      const dia = now ? held.find(row => row.metricType === 'diastolic_bp') : snapshot.dia;
      return {
        ...pair(sys, dia, now ? 'active' : 'entered-in-error', now && held.some(row => current.has(row.id))),
        id: `${day}:${snapshot.id}`, day, correction: snapshot.rows.some((row) => !!row.correctsId),
        ...(now ? { pairIds: held.map((row) => row.id) } : null),
      };
    };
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

function writes(onDay: FileMeasurement[]): FileMeasurement[][] {
  const byId = new Map(onDay.map((row) => [row.id, row]));
  const namedBy = (row: FileMeasurement) => (row.correctsId ? byId.get(row.correctsId) : undefined);
  // A correction must follow the row it names. If a slow clock stamped it earlier, it goes after that row's whole write.
  // One import can stamp several readings of a day alike: each comes right after the one it replaced.
  const placedAt = (row: FileMeasurement, seen = 0): number => {
    const target = namedBy(row);
    const own = Date.parse(createdAt(row)) || 0;
    const before = target && seen < onDay.length ? placedAt(target, seen + 1) : -Infinity;
    return own > before ? own : before + (target?.createdAt === row.createdAt ? 0.01 : WRITE_MS);
  };
  const places = new Map(onDay.map((row) => [row.id, placedAt(row)]));
  // The rows of one save share a clock, so group them by their own stamps first and order whole saves after.
  const ordered = [...onDay].sort((a, b) => createdAt(a).localeCompare(createdAt(b)) || places.get(a.id)! - places.get(b.id)! || a.id.localeCompare(b.id));
  // Correcting one half saves the other again. Correcting both in one save must stay one write,
  // though the web stamps them a moment apart. A first entry is never part of a later correction.
  const savedAgain = (row: FileMeasurement) => {
    const old = namedBy(row);
    return !!old && old.value === row.value && comparatorOf(old).comparator === comparatorOf(row).comparator;
  };
  const found: FileMeasurement[][] = [];
  for (const row of ordered) {
    const open = found.at(-1);
    const target = open?.findIndex((r) => r.id === row.correctsId) ?? -1;
    if (open && target >= 0 && open[target].correctsId && (savedAgain(row) || savedAgain(open[target])) && Date.parse(createdAt(row)) - Date.parse(createdAt(open[0])) <= WRITE_MS) {
      open[target] = row;
      continue;
    }
    const joins = open
      && !open.some((r) => r.metricType === row.metricType)
      && Date.parse(createdAt(row)) - Date.parse(createdAt(open[0])) <= WRITE_MS
      && !open.some((r) => r.id === row.correctsId);
    if (joins) open.push(row);
    else found.push([row]);
  }
  const place = (write: FileMeasurement[]) => Math.max(...write.map((row) => places.get(row.id)!));
  return found.sort((a, b) => place(a) - place(b));
}

function pair(sys: FileMeasurement | undefined, dia: FileMeasurement | undefined, status: HistoryRow['status'], isCurrent: boolean):
  Omit<HistoryRow, 'id' | 'day' | 'correction'> {
  const systolic = sys ? formatDisplayValue('systolic_bp', sys.value, 'si') : null;
  const diastolic = dia ? formatDisplayValue('diastolic_bp', dia.value, 'si') : null;
  const shown = (row: FileMeasurement | undefined, metric: 'systolic_bp' | 'diastolic_bp') => row ? formatValue(metric, row.value, 'si', comparatorOf(row).comparator) : '–';
  const limit = (row: FileMeasurement | undefined, metric: 'systolic_bp' | 'diastolic_bp') =>
    row && comparatorOf(row).comparator ? shown(row, metric) : undefined;
  const systolicLimit = limit(sys, 'systolic_bp');
  const diastolicLimit = limit(dia, 'diastolic_bp');
  return {
    value: `${shown(sys, 'systolic_bp')}/${shown(dia, 'diastolic_bp')}`, systolic, diastolic, status, current: isCurrent,
    ...(sys ? { systolicValue: sys.value } : null), ...(dia ? { diastolicValue: dia.value } : null),
    ...(systolicLimit ? { systolicLimit } : null), ...(diastolicLimit ? { diastolicLimit } : null),
  };
}
