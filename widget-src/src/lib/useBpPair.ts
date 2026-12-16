// One blood pressure pair's typing rules (US-02 AC4-AC9), shared by the vitals
// grid's cell (BpInputCell), ValuePage and the blood pressure widget (US-75 AC2): digits
// only, each half's range by the grid's own reading, a pair the wrong way up as
// the pair's error, both held back while more digits could still give a pair
// that saves, and the systolic -> diastolic auto-advance. Each caller draws its
// own boxes.
import { useRef } from 'react';
import { parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { PRESSURE_ORDER, pressureInverted } from '@roadmap/health-core/validation';
import { pressureBoxText } from '@roadmap/health-core/typed-number';
import { pressureStillSaves } from '@roadmap/health-core/pressure-box-wait';
import { blockNonIntegerKeys, bpDiaAdvance, bpSysAdvance, refuseTypedPast, validateTypedValue } from './blood-test-cell';
import { useAutoAdvance } from './useAutoAdvance';
import { useRangeWait } from './useRangeWait';

export function useBpPair({ sys, dia, clash, onSysChange, onDiaChange, onEnter, next }: {
  sys: string;
  dia: string;
  /** Why the pair cannot be saved as it stands (`SAME_SLOT`). */
  clash?: string;
  onSysChange: (v: string) => void;
  onDiaChange: (v: string) => void;
  /** A form settles the wait in its own submit handler, including native Enter. */
  onEnter: 'submit' | (() => void);
  /** The box after the diastolic, when a complete diastolic moves on to it (US-75 AC2); only while it is empty. */
  next?: () => HTMLInputElement | null;
}) {
  const diaRef = useRef<HTMLInputElement>(null);
  const advanceToDia = useAutoAdvance();
  const advanceToNext = useAutoAdvance();
  // BP is integer-only (US-02 AC4) — block non-digit keystrokes, and a digit past
  // three (onBeforeInput below); a paste that breaks the rule is refused in the change handlers below (US-02 AC20).
  const onKey: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    blockNonIntegerKeys(e);
    if (e.key === 'Enter' && onEnter !== 'submit') { e.preventDefault(); rangeWait.settle(); onEnter(); }
  };
  // US-02 AC9, US-03 AC16: the half being typed keeps back its range error and the
  // pair's order while more digits could still give a pair that saves, judged
  // beside the other half as it reads now (health-core's `pressureStillSaves`,
  // the iPhone's rule): "1" over 80 says nothing; leaving it or Enter shows them.
  const rangeWait = useRangeWait();
  const check = (half: 'sys' | 'dia', text: string) => validateTypedValue(half === 'sys' ? 'systolic_bp' : 'diastolic_bp', text, 'si');
  const stillSaves = (half: 'sys' | 'dia', text: string) =>
    pressureStillSaves(text, check(half, text).range, parseLocalisedNumber(half === 'sys' ? dia : sys), half === 'sys');
  const typedHalf = (half: 'sys' | 'dia', text: string) => rangeWait.typed(half, text, stillSaves(half, text));
  const waits = (half: 'sys' | 'dia', text: string) => rangeWait.waits(half, text) && stillSaves(half, text);
  const [sysWaits, diaWaits] = [waits('sys', sys), waits('dia', dia)];
  const rangeError = (half: 'sys' | 'dia', text: string, waiting: boolean) => (waiting ? undefined : check(half, text).error ?? undefined);
  // Auto-advance systolic → diastolic (US-02 AC6): immediately for an
  // unambiguous 3-digit value, after 800ms for a plausible 2-digit one.
  // A pause moves only if systolic has the focus when it ends (AC6b, the hook's rule: leaving
  // and coming back first still moves); never if dia had content when systolic last changed (health-core's rule).
  const handleSysChange = (raw: string) => {
    const v = pressureBoxText(sys, raw);
    if (v === sys) return;
    typedHalf('sys', v);
    onSysChange(v);
    const adv = bpSysAdvance(v, dia);
    advanceToDia(adv !== 'stay' ? { ambiguous: adv === 'defer', advance: () => diaRef.current?.focus() } : null);
  };
  const handleDiaChange = (raw: string) => {
    const v = pressureBoxText(dia, raw);
    if (v === dia) return;
    typedHalf('dia', v);
    onDiaChange(v);
    const box = next?.();
    if (next) advanceToNext(box && box.value === '' && bpDiaAdvance(v) === 'advance' ? { ambiguous: false, advance: () => box.focus() } : null);
  };
  // A pair the wrong way up is the pair's error, as a clash is (US-02 AC8); it waits as a range error does.
  const inverted = !sysWaits && !diaWaits && pressureInverted(parseLocalisedNumber(sys), parseLocalisedNumber(dia));
  const pairError = clash ?? (inverted ? PRESSURE_ORDER : undefined);
  const sysError = rangeError('sys', sys, sysWaits) ?? pairError;
  const diaError = rangeError('dia', dia, diaWaits) ?? pairError;
  // Each half takes health-core's typed blood pressure: three digits (US-25 AC39).
  // `waiting`: either half holds its words back, so the pair as typed is not a reading yet (US-03 AC17).
  return { diaRef, onKey, onBeforeInput: refuseTypedPast('pressure'), settle: rangeWait.settle, handleSysChange, handleDiaChange, pairError, sysError, diaError, waiting: sysWaits || diaWaits };
}
