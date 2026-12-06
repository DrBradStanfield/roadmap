// Blood pressure as one reading on the phone (US-25 AC17). The record keeps
// two rows, systolic_bp and diastolic_bp, on the same day, as the web's vitals
// matrix pairs them (StartingInfoVitals.tsx). This file writes both or
// neither, and reads them back as pairs.
import type { FileMeasurement, RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { appendMeasurement, correctValue, findActiveInSlot, resolveRecordedAt, slotKey } from '../../packages/health-core/src/record-edits';
import { appendPressurePair } from '../../packages/health-core/src/record-edits-pressure';
import { slotKeeps } from '../../packages/health-core/src/merge-rows';
import { PRESSURE_ORDER, pressureInverted } from '../../packages/health-core/src/validation';
import { currentPressure } from '../../packages/health-core/src/day-readings';
import { BLOOD_PRESSURE_LABEL } from '../../packages/health-core/src/mappings';
import { isActive } from '../../packages/health-core/src/blood-tests';
import { formatDisplayValue } from '../../packages/health-core/src/units-display';
import { formatValue } from '../../packages/health-core/src/lab-limits';
import { comparatorOf } from '../../packages/health-core/src/lab-limits';
import { typedRangeError } from '../../packages/health-core/src/cell-unit';
import { ENTER_A_NUMBER } from '../../packages/health-core/src/cell-input';
import { asTyped } from '../../packages/health-core/src/typed-number';
import type { PressureReading } from '../../packages/health-core/src/row-grade';
import type { HistoryRow, MetricHistory } from './my-data-forms';
import type { PressureEdit, RefusalReason } from './contract';

/** The phone's name for the pair; no row carries it. */
export const BLOOD_PRESSURE = 'blood_pressure';
const HALVES = ['systolic_bp', 'diastolic_bp'] as const;
const UNIT = 'mmHg';
/** Rows this close together can be one write: the web stamps each half with its own clock. */
const WRITE_MS = 5_000;
const CHANGED = 'Your record changed while this was open, so this was not saved. Close this and enter the value again.';

/** contract.ts's PRESSURE_EDIT, the one source (I-2). */
export type { PressureEdit } from './contract';

type Outcome =
  | { ok: true; file: RoadmapFile }
  | { ok: false; reason: RefusalReason; message: string; existingId?: string };

/**
 * Both halves, or neither. A new reading is health-core's pair write
 * (`appendPressurePair`); on a day already holding a half, each half is its
 * own write (`appendMeasurement`, or `correctValue` when replacing), applied
 * to the record in turn; the first refusal returns, and the record given is
 * never changed, so a refused half leaves nothing behind.
 */
export function applyPressure(file: RoadmapFile, edit: PressureEdit, now: string): Outcome {
  const values = [edit.systolic, edit.diastolic];
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return { ok: false, reason: 'invalid-value', message: 'A blood pressure needs both numbers.' };
  }
  const day = resolveRecordedAt(edit.day, { now });
  const held = HALVES.map((metric) => (typeof day === 'string' ? findActiveInSlot(file, 'measurement', metric, day) : undefined));
  // The web's order (ValuePage.tsx): each changed half's range in its cell words, the top first, then the
  // pair's order (US-25 AC44). A half the edit leaves as it is is not judged again, as before.
  // A changed half is a whole mmHg, as its box takes it (US-02 AC20): a fraction is refused in the boxes' words. A half
  // left as it was keeps its stored value, a device's 120.5 included.
  if (HALVES.some((metric, index) => !unchanged(held[index], values[index]) && asTyped(metric, values[index]) !== values[index])) {
    return { ok: false, reason: 'invalid-value', message: ENTER_A_NUMBER };
  }
  const range = HALVES.map((metric, index) => (unchanged(held[index], values[index]) ? null : typedRangeError(metric, values[index], 'si'))).find(Boolean);
  if (range) return { ok: false, reason: 'out-of-range', message: range };
  if (pressureInverted(edit.systolic, edit.diastolic)) return { ok: false, reason: 'out-of-range', message: PRESSURE_ORDER };
  if (typeof day !== 'string') return day;
  // Ask before touching a day that holds either half, so a free half is never written alone.
  const taken = held.find((row) => row !== undefined);
  if (taken && !edit.replace) {
    return { ok: false, reason: 'slot-occupied', message: `Blood pressure already has a value on ${day}.`, existingId: taken.id };
  }
  // A replace names the rows it saw; if another device has moved them since, the
  // user is overwriting a value they never saw (Codex R1, adversary R3).
  if (edit.replace && !sameIds(edit.seenIds, held.flatMap((row) => (row ? [row.id] : [])))) {
    return { ok: false, reason: 'record-changed', message: CHANGED };
  }
  // A day holding neither half takes both at once: a half alone is refused (US-02 AC16).
  if (!taken) {
    const pair = appendPressurePair(file, { systolic: edit.systolic, diastolic: edit.diastolic, unit: UNIT, recordedAt: day, now });
    return pair.ok ? { ok: true, file: pair.file } : { ok: false, reason: pair.reason, message: pair.message };
  }
  let next = file;
  // A lower bottom number goes first, so neither half, written alone, inverts the pair (US-02 AC8).
  const order = held[1] && edit.diastolic < held[1].value ? [1, 0] : [0, 1];
  for (const index of order) {
    const metricType = HALVES[index];
    const old = held[index];
    // Only a changed half is corrected. Re-correcting an unchanged one would join
    // merge's last-writer-wins and could undo another device's fix of that half.
    if (unchanged(old, values[index])) continue;
    const result = old
      ? correctValue(next, { id: old.id, newValue: values[index], unit: UNIT, now })
      : appendMeasurement(next, { metricType, value: values[index], unit: UNIT, recordedAt: day, now });
    if (!result.ok) return { ok: false, reason: result.reason, message: result.message };
    next = result.file;
  }
  return { ok: true, file: next };
}

/** A half the day already holds at this value: the edit leaves it as it is. */
const unchanged = (old: { value: number } | undefined, value: number) => !!old && Math.abs(old.value - value) < 1e-9;

function sameIds(seen: unknown, held: string[]): boolean {
  if (!Array.isArray(seen) || seen.length !== held.length) return false;
  return held.every((id) => seen.includes(id));
}

/**
 * Every blood pressure, newest day first. Each day is replayed (orchestrator,
 * 2026-10-22): its rows, both halves, active or not, in write order, grouped
 * into writes (`writes`); each write sets its halves on the pair and leaves a
 * snapshot. The day's pair now is shown active; every other snapshot is struck,
 * newest first. A row merge set aside (entered in error, no correction naming
 * it) shows over the pair as it stood but never changes it, so a lost write
 * cannot leak into the pair later writes build on. A half not yet written is a dash.
 */
export function pressureHistory(file: RoadmapFile, excludedFields: readonly string[], shown?: Map<string, PressureReading>): Omit<MetricHistory, 'markers'> {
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
      // `shown`: each active pair's stored halves, so My health grades the pair it shows (adversary R1).
      // Both halves present, each with its limit if it was printed as one (US-12 AC20).
      if (now && snapshot.sys && snapshot.dia) {
        shown?.set(`${day}:${snapshot.id}`, { value: snapshot.sys.value, ...comparatorOf(snapshot.sys), dia: { value: snapshot.dia.value, ...comparatorOf(snapshot.dia) } });
      }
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
