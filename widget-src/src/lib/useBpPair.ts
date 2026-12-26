import { useRef } from 'react';
import { PRESSURE_ORDER, pressureInverted } from '@roadmap/health-core/validation';
import { pressureBoxText } from '@roadmap/health-core/typed-number';
import { sameMetricUnit } from '@roadmap/health-core/units-reported';
import { pressureStillSaves } from '@roadmap/health-core/pressure-box-wait';
import { bpDiaAdvance, bpSysAdvance, readTypedValue, refuseTypedPast, validateTypedValue } from './blood-test-cell';
import { useAutoAdvance } from './useAutoAdvance';
import { useRangeWait } from './useRangeWait';

// The focus moves on at 118, so the unit of "118 mmHg" lands in the next box. Its last key empties that box again.
// Only a key at the end: a pasted unit must never clear a number.
const typedText = (old: string, raw: string) =>
  (raw.length === old.length + 1 && raw.startsWith(old) && sameMetricUnit('systolic_bp', 'mmHg', raw) ? '' : pressureBoxText(old, raw));

export function useBpPair({ sys, dia, clash, onSysChange, onDiaChange, onEnter, next }: {
  sys: string;
  dia: string;
  /** Why the pair cannot be saved as it stands (`SAME_SLOT`). */
  clash?: string;
  onSysChange: (v: string) => void;
  onDiaChange: (v: string) => void;
  /** A form settles the wait in its own submit handler, including native Enter. */
  onEnter: 'submit' | (() => void);
  /** After a complete diastolic, focus the next input only if that input is empty. */
  next?: () => HTMLInputElement | null;
}) {
  const diaRef = useRef<HTMLInputElement>(null);
  const advanceToDia = useAutoAdvance();
  const advanceToNext = useAutoAdvance();
  const onKey: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    if (e.key === 'Enter' && onEnter !== 'submit') { e.preventDefault(); rangeWait.settle(); onEnter(); }
  };
  const rangeWait = useRangeWait();
  const metricOf = (half: 'sys' | 'dia') => (half === 'sys' ? 'systolic_bp' : 'diastolic_bp');
  const check = (half: 'sys' | 'dia', text: string) => validateTypedValue(metricOf(half), text, 'si');
  const read = (half: 'sys' | 'dia') => readTypedValue(metricOf(half), half === 'sys' ? sys : dia, 'si');
  const stillSaves = (half: 'sys' | 'dia', text: string) =>
    pressureStillSaves(text, check(half, text).range, read(half === 'sys' ? 'dia' : 'sys'), half === 'sys');
  const typedHalf = (half: 'sys' | 'dia', text: string) => rangeWait.typed(half, text, stillSaves(half, text));
  const waits = (half: 'sys' | 'dia', text: string) => rangeWait.waits(half, text) && stillSaves(half, text);
  const [sysWaits, diaWaits] = [waits('sys', sys), waits('dia', dia)];
  const rangeError = (half: 'sys' | 'dia', text: string, waiting: boolean) => (waiting ? undefined : check(half, text).error ?? undefined);
  const handleSysChange = (raw: string) => {
    const v = typedText(sys, raw);
    if (v === sys) return;
    typedHalf('sys', v);
    onSysChange(v);
    // Defer a plausible two-digit value for 800 ms. Check focus at the end, even after leaving and returning.
    // Never advance if diastolic had content when systolic last changed.
    const adv = bpSysAdvance(v, dia);
    advanceToDia(adv !== 'stay' ? { ambiguous: adv === 'defer', advance: () => diaRef.current?.focus() } : null);
  };
  const handleDiaChange = (raw: string) => {
    const v = typedText(dia, raw);
    if (v === dia) return;
    typedHalf('dia', v);
    onDiaChange(v);
    const box = next?.();
    if (next) advanceToNext(box && box.value === '' && bpDiaAdvance(v) === 'advance' ? { ambiguous: false, advance: () => box.focus() } : null);
  };
  const inverted = !sysWaits && !diaWaits && pressureInverted(read('sys'), read('dia'));
  const pairError = clash ?? (inverted ? PRESSURE_ORDER : undefined);
  const sysError = rangeError('sys', sys, sysWaits) ?? pairError;
  const diaError = rangeError('dia', dia, diaWaits) ?? pairError;
  return { diaRef, onKey, onBeforeInput: refuseTypedPast('pressure'), settle: rangeWait.settle, handleSysChange, handleDiaChange, pairError, sysError, diaError };
}
