import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { appendMeasurement, correctValue, findActiveInSlot, resolveRecordedAt } from '../../packages/health-core/src/record-edits';
import { appendPressurePair } from '../../packages/health-core/src/record-edits-pressure';
import { PRESSURE_ORDER, pressureInverted } from '../../packages/health-core/src/validation';
import { typedRangeError } from '../../packages/health-core/src/cell-unit';
import type { PressureEdit, RefusalReason } from './contract';
import { HALVES, UNIT } from '../../packages/health-core/src/record-pressure-history';

export const CHANGED = 'Your record changed while this was open, so this was not saved. Close this and enter the value again.';

type Outcome =
  | { ok: true; file: RoadmapFile }
  | { ok: false; reason: RefusalReason; message: string; existingId?: string };

// Save both halves on the same day or leave the record unchanged.
export function applyPressure(file: RoadmapFile, edit: PressureEdit, now: string): Outcome {
  const values = [edit.systolic, edit.diastolic];
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return { ok: false, reason: 'invalid-value', message: 'A blood pressure needs both numbers.' };
  }
  const day = resolveRecordedAt(edit.day, { now });
  const held = HALVES.map((metric) => (typeof day === 'string' ? findActiveInSlot(file, 'measurement', metric, day) : undefined));
  const range = HALVES.map((metric, index) => (unchanged(held[index], values[index]) ? null : typedRangeError(metric, values[index], 'si'))).find(Boolean);
  if (range) return { ok: false, reason: 'out-of-range', message: range };
  if (pressureInverted(edit.systolic, edit.diastolic)) return { ok: false, reason: 'out-of-range', message: PRESSURE_ORDER };
  if (typeof day !== 'string') return day;
  const taken = held.find((row) => row !== undefined);
  if (taken && !edit.replace) {
    return { ok: false, reason: 'slot-occupied', message: `Blood pressure already has a value on ${day}.`, existingId: taken.id };
  }
  // A replacement must name the rows it saw or it could overwrite an unseen value.
  if (edit.replace && !sameIds(edit.seenIds, held.flatMap((row) => (row ? [row.id] : [])))) {
    return { ok: false, reason: 'record-changed', message: CHANGED };
  }
  if (!taken) {
    const pair = appendPressurePair(file, { systolic: edit.systolic, diastolic: edit.diastolic, unit: UNIT, recordedAt: day, now });
    return pair.ok ? { ok: true, file: pair.file } : { ok: false, reason: pair.reason, message: pair.message };
  }
  let next = file;
  // Write a decrease in diastolic pressure first to avoid inverting the pair between writes.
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

const unchanged = (old: { value: number } | undefined, value: number) => !!old && Math.abs(old.value - value) < 1e-9;

function sameIds(seen: unknown, held: string[]): boolean {
  if (!Array.isArray(seen) || seen.length !== held.length) return false;
  return held.every((id) => seen.includes(id));
}
