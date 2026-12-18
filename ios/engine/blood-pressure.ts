// Blood pressure as one reading on the phone (US-25 AC17). The record keeps
// two rows, systolic_bp and diastolic_bp, on the same day, as the web's vitals
// matrix pairs them (StartingInfoVitals.tsx). This file writes both or
// neither. record-pressure-history.ts reads them back as pairs.
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { appendMeasurement, correctValue, findActiveInSlot, resolveRecordedAt } from '../../packages/health-core/src/record-edits';
import { appendPressurePair } from '../../packages/health-core/src/record-edits-pressure';
import { PRESSURE_ORDER, pressureInverted } from '../../packages/health-core/src/validation';
import { typedRangeError } from '../../packages/health-core/src/cell-unit';
import type { PressureEdit, RefusalReason } from './contract';
import { HALVES, UNIT } from '../../packages/health-core/src/record-pressure-history';

const CHANGED = 'Your record changed while this was open, so this was not saved. Close this and enter the value again.';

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
