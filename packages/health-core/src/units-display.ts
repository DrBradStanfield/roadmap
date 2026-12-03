/** How a canonical value prints: display units, decimal places, ranges, graded readings and US height (moved from units.ts). */
import {
  UNIT_DEFS, CM_PER_INCH, HBA1C_THRESHOLDS, LPA_THRESHOLDS, PSA_THRESHOLDS,
  toCanonicalValue, fromCanonicalValue, type MetricType, type UnitSystem, type ValidationRange,
} from './units';

/**
 * Decimal places for `system`, or for a printed unit `scale` times its label
 * (`UnitAlias.scale`), which keeps the label's step: Lp(a) in mg/L, a tenth
 * of mg/dL, shows whole numbers beside mg/dL's one place (US-05 AC2).
 */
export function unitDecimalPlaces(metric: MetricType, system: UnitSystem, scale = 1): number {
  return Math.max(0, UNIT_DEFS[metric].decimalPlaces[system] + Math.round(Math.log10(scale)));
}

/**
 * A range's end at `dp` places, rounded toward the inside of the range, so a
 * value past the printed number is past the real bound too: 12.9 mmol/L of
 * LDL is 498.8 mg/dL, printed 498, since 499 is refused (US-35 AC17).
 * toPrecision strips float noise before the floor or ceiling.
 */
export function roundBoundInward(value: number, dp: number, end: 'min' | 'max'): number {
  const scale = 10 ** dp;
  const steps = Number((value * scale).toPrecision(12));
  return (end === 'max' ? Math.floor(steps) : Math.ceil(steps)) / scale;
}

/** A range in words: "0–12.9 mmol/L", or "above 0, up to 12.9 mmol/L" when
 *  the floor itself is refused. */
export function formatRange(range: ValidationRange, unitLabel: string): string {
  return range.minExclusive
    ? `above ${range.min}, up to ${range.max} ${unitLabel}`
    : `${range.min}–${range.max} ${unitLabel}`;
}

/** Format a canonical value for display (converted + rounded). */
export function formatDisplayValue(
  metric: MetricType,
  canonicalValue: number,
  system: UnitSystem,
): string {
  const display = fromCanonicalValue(metric, canonicalValue, system);
  const dp = UNIT_DEFS[metric].decimalPlaces[system];
  return display.toFixed(dp);
}

/**
 * The number a "<X" target prints: the first value, at the metric's display
 * step, that the plan grades at or past `line` (canonical). A displayed value
 * then reads on the side of X the plan grades it: 54 mg/dL of LDL is 1.396
 * mmol/L, below the 1.4 target, so the target prints as 55 (US-07 AC5).
 * `graded` is the plan's own test on a canonical value, for a line the plan
 * does not compare directly (the waist, US-06 AC5). `unitScale` walks a
 * printed unit that is a multiple of `system`'s label (`UnitAlias.scale`:
 * Lp(a) in mg/L, US-05 AC2) at its own step.
 */
export function formatTargetLine(
  metric: MetricType,
  line: number,
  system: UnitSystem,
  graded: (canonical: number) => boolean = (v) => v >= line,
  unitScale = 1,
): string {
  // No step is past a line that is not finite: the walk would never end.
  if (!Number.isFinite(line)) return formatDisplayValue(metric, line, system);
  const dp = unitDecimalPlaces(metric, system, unitScale);
  const scale = 10 ** dp;
  // Start a step below the line's own display value and walk up.
  let steps = Math.floor(fromCanonicalValue(metric, line, system) / unitScale * scale) - 1;
  while (!graded(toCanonicalValue(metric, steps / scale * unitScale, system))) steps++;
  return (steps / scale).toFixed(dp);
}

/**
 * A value as it prints beside its "<X" line (`formatTargetLine`, same
 * `line` and `graded`): rounded as `formatDisplayValue` rounds it, unless
 * that puts it on the other side of X from the plan's grade. A value graded
 * at or past the line then shows X: 1.40 mmol/L of LDL is 54.1 mg/dL, so 55
 * beside "<55". A value graded below it shows one more decimal place,
 * rounded down: 54 mg/dL is 1.3964 mmol/L, so 1.39 beside "<1.4". A value on
 * the display grid, as typed in the shown unit, shows as typed (US-07 AC5,
 * US-06 AC5).
 */
export function formatGradedValue(
  metric: MetricType,
  canonical: number,
  system: UnitSystem,
  line: number,
  graded: (canonical: number) => boolean = (v) => v >= line,
): string {
  const shown = formatDisplayValue(metric, canonical, system);
  const dp = UNIT_DEFS[metric].decimalPlaces[system];
  const scale = 10 ** dp;
  // In display steps: X, and the value as rounded.
  const x = Math.round(Number(formatTargetLine(metric, line, system, graded)) * scale);
  const past = graded(canonical);
  if (past === Math.round(Number(shown) * scale) >= x) return shown;
  if (past) return (x / scale).toFixed(dp);
  // Floor at the finer step; toPrecision strips float noise (1.39 * 100 is
  // 138.99…), and the cap keeps a value a hair under the line below X.
  const fine = scale * 10;
  const floored = Math.floor(Number((fromCanonicalValue(metric, canonical, system) * fine).toPrecision(12)));
  return (Math.min(floored, x * 10 - 1) / fine).toFixed(dp + 1);
}

/** Whether a metric prints differently in SI and conventional units, so a unit toggle does something (not mmHg, not PSA's ng/mL). */
export function hasUnitChoice(metric: MetricType): boolean {
  return UNIT_DEFS[metric].label.si !== UNIT_DEFS[metric].label.conventional;
}

/** Get the display unit label for a metric (e.g. "mg/dL" or "mmol/L"). */
export function getDisplayLabel(metric: MetricType, system: UnitSystem): string {
  return UNIT_DEFS[metric].label[system];
}

/** Get the validation range in the user's display units. */
export function getDisplayRange(
  metric: MetricType,
  system: UnitSystem,
): ValidationRange {
  const def = UNIT_DEFS[metric];
  if (system === 'si') return def.validationRange.si;
  // US units: the hand-written round numbers, but never past the record's SI
  // bounds converted and rounded inward, so every number the field accepts is
  // one the record accepts (US-35 AC17). The table overshot at some ends: 44
  // lbs is 19.96 kg, under the 20 kg floor, and 79 in is 200.66 cm, over the
  // 200 cm waist ceiling (US-05 AC2b). Where the table sits inside, it stands,
  // and so does its exclusive floor (US-03 AC7).
  const table = def.validationRange.conventional;
  const { min, max } = def.validationRange.si;
  const dp = def.decimalPlaces.conventional;
  const ends = [def.fromCanonical.conventional(min), def.fromCanonical.conventional(max)];
  return {
    ...table,
    min: Math.max(table.min, roundBoundInward(Math.min(...ends), dp, 'min')),
    max: Math.min(table.max, roundBoundInward(Math.max(...ends), dp, 'max')),
  };
}

/**
 * A value as it prints beside its grade: HbA1c, Lp(a) and PSA by
 * `formatGradedValue` at each of their grade lines (5.7 and 6.5 %, 75 and
 * 125 nmol/L, 4.0 ng/mL), so 47 mmol/mol reads 6.45 % in the prediabetic
 * range, not 6.5 %, and a PSA of 3.96 ng/mL reads 3.96, not 4.0 (US-06 AC18).
 * The lines are many display steps apart, so at most one moves the number.
 * Any other metric prints as `formatDisplayValue` (US-07 AC15).
 */
export function formatGradedReading(metric: MetricType, canonical: number, system: UnitSystem): string {
  const lines = metric === 'hba1c' ? Object.values(HBA1C_THRESHOLDS)
    : metric === 'lpa' ? Object.values(LPA_THRESHOLDS) : metric === 'psa' ? Object.values(PSA_THRESHOLDS) : [];
  const shown = formatDisplayValue(metric, canonical, system);
  for (const line of lines) {
    const graded = formatGradedValue(metric, canonical, system, line);
    if (graded !== shown) return graded;
  }
  return shown;
}

// ---------------------------------------------------------------------------
// Feet/inches conversion helpers (for US height display)
// ---------------------------------------------------------------------------
// Feet/inches conversion
const INCHES_PER_FOOT = 12;


/**
 * Convert total inches to feet and remaining inches.
 * @returns { feet: number, inches: number } - feet is whole number, inches is 0-11
 */
export function inchesToFeetInches(totalInches: number): { feet: number; inches: number } {
  const feet = Math.floor(totalInches / INCHES_PER_FOOT);
  const inches = Math.round(totalInches % INCHES_PER_FOOT);
  // Handle rounding edge case (11.5+ inches rounds to 12)
  if (inches >= INCHES_PER_FOOT) {
    return { feet: feet + 1, inches: 0 };
  }
  return { feet, inches };
}

/**
 * Convert feet and inches to total inches.
 */
export function feetInchesToInches(feet: number, inches: number): number {
  return feet * INCHES_PER_FOOT + inches;
}

/**
 * Convert cm to feet and inches for display.
 */
export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const totalInches = cm / CM_PER_INCH;
  return inchesToFeetInches(totalInches);
}

/**
 * Convert feet and inches to cm for storage.
 */
export function feetInchesToCm(feet: number, inches: number): number {
  const totalInches = feetInchesToInches(feet, inches);
  return totalInches * CM_PER_INCH;
}

/**
 * Format height for display in the user's unit system.
 * Returns "X'Y"" for conventional or "X cm" for SI.
 */
export function formatHeightDisplay(cm: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'si') {
    return `${Math.round(cm)} cm`;
  }
  const { feet, inches } = cmToFeetInches(cm);
  return `${feet}'${inches}"`;
}
