
import { type UnitSystem, toCanonicalValue } from '@roadmap/health-core/units';
import { PRESSURE_NEEDS_BOTH } from '@roadmap/health-core/pressure-halves';
import { PRESSURE_ORDER, pressureInverted } from '@roadmap/health-core/validation';
import { readTypedValue, validateTypedValue } from './blood-test-cell';

// A save must commit systolic and diastolic together in whole mmHg, or neither.
export function bpPairOf(sys: string, dia: string): { systolic_bp: number; diastolic_bp: number } | null {
  const pair = bpPairForSave(sys, dia);
  return typeof pair === 'string' ? null : pair;
}

export function bpPairForSave(sys: string, dia: string) {
  if (sys === '' || dia === '') return PRESSURE_NEEDS_BOTH;
  const fault = validateTypedValue('systolic_bp', sys, 'si').error ?? validateTypedValue('diastolic_bp', dia, 'si').error;
  if (fault) return fault;
  const s = readTypedValue('systolic_bp', sys, 'si')!, d = readTypedValue('diastolic_bp', dia, 'si')!;
  return pressureInverted(s, d) ? PRESSURE_ORDER : { systolic_bp: s, diastolic_bp: d };
}

// Sys and dia share one cell.
export type VitalsKey = 'weight' | 'waist' | 'sys' | 'dia';
// A weight's or waist's unit is kept under its field.
export const FIELD_OF = { weight: 'weightKg', waist: 'waistCm', sys: 'systolicBp', dia: 'diastolicBp' } as const;

// `values` is in SI by metric, or null if the cell cannot be saved. BP stays in mmHg.
// `lone` marks a pair with one half typed and in range.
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
    const lone = (!sys || !dia) && !validateTypedValue(sys ? 'systolic_bp' : 'diastolic_bp', sys || dia, 'si').error;
    cells.push({ keys: ['sys', 'dia'], values: bpPairOf(sys, dia), ...(lone ? { lone } : {}) });
  }
  return cells;
}
