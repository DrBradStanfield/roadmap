// US-02 AC9, US-03 AC14 and AC16: when a blood pressure box being typed in holds back its words (a range message or
// PRESSURE_ORDER). One rule for both clients: the web's boxes read it through widget-src/src/lib/useBpPair.ts; the
// iPhone's sheet keeps a native copy (`BloodPressureSheet.stillSaves`), held to __fixtures__/pressure-box-cases.json
// by BloodPressureBoxTableTests.swift, as typing never waits on the engine.
import { asciiDigits, parseLocalisedNumber } from './parseNumber';
import { TYPED_NUMBER_FIELDS } from './typed-number';

/** A box's input range in mmHg; null where none is served (the box's three digits). */
export interface PressureRange { min: number; max: number }

/**
 * Whether more digits typed after `text` could still give a half inside `range` on the right side of `other`, the
 * other half as it reads (any, while that box is empty): `top` is the systolic, which must end above it. Nothing typed,
 * or 0 in any spelling, waits for nothing: no digit after a zero makes a larger number than the digit alone, and the
 * walk would never end. The box holds three digits (`TYPED_NUMBER_FIELDS.pressure`), leading zeros counted, so the walk
 * takes only the slots left: "012" waits for nothing, "01" for one digit (US-03 AC17). Arabic-Indic digits read as their
 * ASCII twins (`parseLocalisedNumber`).
 */
export function pressureStillSaves(text: string, range: PressureRange | null, other: number | undefined, top: boolean): boolean {
  const n = parseLocalisedNumber(text);
  if (n === undefined || !(n > 0)) return false;
  const { min, max } = range ?? { min: 0, max: 999 };
  const typed = asciiDigits(text).replace(/[^0-9]/g, '').length;
  for (let low = n * 10, span = 10, left = TYPED_NUMBER_FIELDS.pressure.whole - typed; left > 0 && low <= max; low *= 10, span *= 10, left--) {
    const from = Math.max(low, min), to = Math.min(low + span - 1, max);
    if (from <= to && (other === undefined || (top ? to > other : from < other))) return true;
  }
  return false;
}
