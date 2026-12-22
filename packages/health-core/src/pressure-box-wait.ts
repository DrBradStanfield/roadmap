// Mirror changes in iOS BloodPressureSheet.stillSaves and __fixtures__/pressure-box-cases.json.
import { asciiDigits, parseLocalisedNumber } from './parseNumber';
import { TYPED_NUMBER_FIELDS } from './typed-number';

/** Input range in mmHg. A null range leaves the three-digit limit, including leading zeros. */
export interface PressureRange { min: number; max: number }

// top means systolic, which must end above the other half. An empty other box imposes no order.
// Zero never waits. A digit after zero gives the same number as the digit alone.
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
