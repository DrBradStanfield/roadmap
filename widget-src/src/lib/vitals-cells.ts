// What is typed into the vitals matrix (StartingInfoVitals), as a commit
// saves it: the keys a cell is typed under, and the blood-pressure pair that
// saves together or not at all.

import { type UnitSystem, toCanonicalValue } from '@roadmap/health-core/units';
import { pressureInverted } from '@roadmap/health-core/validation';
import { readTypedValue, validateTypedValue } from './blood-test-cell';

// ── Blood-pressure helpers (atomic sys+dia pair) ─────────────────────────
// BP is a two-field value: a save must commit systolic AND diastolic together
// or neither.

/** Both halves as a commit saves them, or null: each a number its cell shows
 *  no error for (`validateTypedValue`: in range, a whole mmHg, US-02 AC20), the
 *  right way up (US-02 AC8) — the gate that stops a commit from saving a
 *  half-entered, swapped or refused BP pair. */
function bpPairOf(sys: string, dia: string): { systolic_bp: number; diastolic_bp: number } | null {
  const read = (metric: 'systolic_bp' | 'diastolic_bp', text: string) =>
    (validateTypedValue(metric, text, 'si').error ? undefined : readTypedValue(metric, text, 'si'));
  const s = read('systolic_bp', sys), d = read('diastolic_bp', dia);
  return s !== undefined && d !== undefined && !pressureInverted(s, d) ? { systolic_bp: s, diastolic_bp: d } : null;
}

/** Whether the pair can be saved as it stands (`bpPairOf`). */
export const bpPairReady = (sys: string, dia: string): boolean => bpPairOf(sys, dia) !== null;

/** What is typed in a vitals cell: a weight, a waist, or one half of a
 *  blood pressure (sys and dia share one cell). */
export type VitalsKey = 'weight' | 'waist' | 'sys' | 'dia';
/** The field each one is: a weight's or waist's unit is kept under it. */
export const FIELD_OF = { weight: 'weightKg', waist: 'waistCm', sys: 'systolicBp', dia: 'diastolicBp' } as const;

/** One column's typed vitals (the draft's, or a saved column's empty cells)
 *  as the cells a commit saves: a weight, a waist, a BP pair committed
 *  together (mmHg is stored as typed). `values` (SI, by metric) is null for a
 *  cell that cannot be saved as it stands: out of range, not a number, or
 *  half a pair; `lone` marks a pair with one half typed, in range (US-02 AC17). */
export function vitalsCellsOf(
  typed: Partial<Record<VitalsKey, string>>,
  unitFor: (metric: 'weight' | 'waist') => UnitSystem,
): Array<{ keys: VitalsKey[]; values: Record<string, number> | null; lone?: boolean }> {
  const cells: Array<{ keys: VitalsKey[]; values: Record<string, number> | null; lone?: boolean }> = [];
  for (const metric of ['weight', 'waist'] as const) {
    const text = typed[metric];
    if (!text) continue;
    const unit = unitFor(metric);
    const ok = !validateTypedValue(metric, text, unit).error;
    cells.push({ keys: [metric], values: ok ? { [metric]: toCanonicalValue(metric, readTypedValue(metric, text, unit)!, unit) } : null });
  }
  const { sys = '', dia = '' } = typed;
  if (sys || dia) {
    // One half typed, and in range: its own error, if any, is said first.
    const lone = (!sys || !dia) && !validateTypedValue(sys ? 'systolic_bp' : 'diastolic_bp', sys || dia, 'si').error;
    cells.push({ keys: ['sys', 'dia'], values: bpPairOf(sys, dia), ...(lone ? { lone } : {}) });
  }
  return cells;
}
