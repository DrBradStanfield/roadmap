// US-03 AC13 (the web) and AC14 (the iPhone): what a blood pressure's two boxes send when a day's reading is corrected,
// stated once and pinned by __fixtures__/pressure-correction-cases.json. A half still showing the saved half sends it as
// stored, so a 128.4 printed "128" is never rewritten as 128; any other text is the typed number. The web's matrix save
// writes nothing for such a half (`sameAsSaved`), and the iPhone's engine leaves a half sent at its stored value alone
// (`unchanged` in ios/engine/blood-pressure.ts), so on both the saved row stays. A pin only: no client reads this file
// yet; the iPhone's twin is BloodPressureSheet.pair, replayed against the table by BloodPressureTableTests.swift.
import { readTypedValue, sameAsSaved } from './cell-input';
import { asciiDigits } from './parseNumber';

/** The day's saved pair as the correcting boxes open on it: each half as printed, and as stored (null: a missing half,
 *  or an older iPhone engine that sends no stored value). */
export interface OpenedPair { systolic: string | null; diastolic: string | null; systolicValue: number | null; diastolicValue: number | null }

/** One half's number: the stored half when the box still reads as the printed one (`sameAsSaved`, in mmHg), else the
 *  typed number, or null while the box reads as none. Digits are read as the web's box holds them, ASCII. Pure. */
export function pressureHalfSent(metric: 'systolic_bp' | 'diastolic_bp', text: string, shown: string | null, stored: number | null): number | null {
  const typed = readTypedValue(metric, asciiDigits(text), 'si');
  if (typed === undefined) return null;
  return shown !== null && stored !== null && sameAsSaved(typed, shown, typed, stored) ? stored : typed;
}

/** Both numbers Save sends, or null until both read: Save waits for it. `opened`: the saved pair a correction opened
 *  on; null for a new reading. Pure. */
export function pressurePairSent(systolic: string, diastolic: string, opened: OpenedPair | null): { systolic: number; diastolic: number } | null {
  const s = pressureHalfSent('systolic_bp', systolic, opened?.systolic ?? null, opened?.systolicValue ?? null);
  const d = pressureHalfSent('diastolic_bp', diastolic, opened?.diastolic ?? null, opened?.diastolicValue ?? null);
  return s === null || d === null ? null : { systolic: s, diastolic: d };
}
