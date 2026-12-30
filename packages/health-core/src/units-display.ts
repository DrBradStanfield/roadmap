import {
  UNIT_DEFS, CM_PER_INCH, HBA1C_THRESHOLDS, HDL_THRESHOLDS, LPA_THRESHOLDS, PSA_LINES,
  toCanonicalValue, fromCanonicalValue, type MetricType, type UnitSystem, type ValidationRange,
} from './units';

/** `scale` is the printed unit as a multiple of the label's unit (0.1 for mg/L beside mg/dL). */
export function unitDecimalPlaces(metric: MetricType, system: UnitSystem, scale = 1): number {
  return Math.max(0, UNIT_DEFS[metric].decimalPlaces[system] + Math.round(Math.log10(scale)));
}

export function roundBoundInward(value: number, dp: number, end: 'min' | 'max'): number {
  const scale = 10 ** dp;
  const steps = Number((value * scale).toPrecision(12));
  return (end === 'max' ? Math.floor(steps) : Math.ceil(steps)) / scale;
}

export function formatRange(range: ValidationRange, unitLabel: string): string {
  return range.minExclusive
    ? `above ${range.min}, up to ${range.max} ${unitLabel}`
    : `${range.min}–${range.max} ${unitLabel}`;
}

export function formatDisplayValue(
  metric: MetricType,
  canonicalValue: number,
  system: UnitSystem,
): string {
  const display = fromCanonicalValue(metric, canonicalValue, system);
  const dp = UNIT_DEFS[metric].decimalPlaces[system];
  return display.toFixed(dp);
}

// `line` is canonical. `unitScale` has the same meaning as in unitDecimalPlaces.
// `graded` must eventually accept a canonical value or the walk never ends.
export function formatTargetLine(
  metric: MetricType,
  line: number,
  system: UnitSystem,
  graded: (canonical: number) => boolean = (v) => v >= line,
  unitScale = 1,
): string {
  if (!Number.isFinite(line)) return formatDisplayValue(metric, line, system);
  const dp = unitDecimalPlaces(metric, system, unitScale);
  const scale = 10 ** dp;
  let steps = Math.floor(fromCanonicalValue(metric, line, system) / unitScale * scale) - 1;
  while (!graded(toCanonicalValue(metric, steps / scale * unitScale, system))) steps++;
  return (steps / scale).toFixed(dp);
}

/** Pass the same `line` and `graded` as `formatTargetLine` so the printed value agrees with its "<X" target. */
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
  const x = Math.round(Number(formatTargetLine(metric, line, system, graded)) * scale);
  const past = graded(canonical);
  if (past === Math.round(Number(shown) * scale) >= x) return shown;
  if (past) return (x / scale).toFixed(dp);
  const fine = scale * 10;
  const floored = Math.floor(Number((fromCanonicalValue(metric, canonical, system) * fine).toPrecision(12)));
  return (Math.min(floored, x * 10 - 1) / fine).toFixed(dp + 1);
}

export function hasUnitChoice(metric: MetricType): boolean {
  return UNIT_DEFS[metric].label.si !== UNIT_DEFS[metric].label.conventional;
}

export function getDisplayLabel(metric: MetricType, system: UnitSystem): string {
  return UNIT_DEFS[metric].label[system];
}

export function getDisplayRange(
  metric: MetricType,
  system: UnitSystem,
): ValidationRange {
  const def = UNIT_DEFS[metric];
  if (system === 'si') return def.validationRange.si;
  // Every number the field accepts must fit the record's SI bounds.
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

export function formatGradedReading(metric: MetricType, canonical: number, system: UnitSystem, sex?: 'male' | 'female'): string {
  // Grade lines must be far enough apart that at most one changes the printed value.
  const lines = metric === 'hba1c' ? Object.values(HBA1C_THRESHOLDS)
    : metric === 'lpa' ? Object.values(LPA_THRESHOLDS) : metric === 'psa' ? [PSA_LINES.under70, PSA_LINES.from70]
    : metric === 'hdl' && sex ? [sex === 'male' ? HDL_THRESHOLDS.lowMale : HDL_THRESHOLDS.lowFemale].filter((line) => canonical < line) : [];
  const shown = formatDisplayValue(metric, canonical, system);
  for (const line of lines) {
    const graded = formatGradedValue(metric, canonical, system, line);
    if (graded !== shown) return graded;
  }
  return shown;
}

const INCHES_PER_FOOT = 12;

export function inchesToFeetInches(totalInches: number): { feet: number; inches: number } {
  const feet = Math.floor(totalInches / INCHES_PER_FOOT);
  const inches = Math.round(totalInches % INCHES_PER_FOOT);
  if (inches >= INCHES_PER_FOOT) {
    return { feet: feet + 1, inches: 0 };
  }
  return { feet, inches };
}

export function feetInchesToInches(feet: number, inches: number): number {
  return feet * INCHES_PER_FOOT + inches;
}

export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const totalInches = cm / CM_PER_INCH;
  return inchesToFeetInches(totalInches);
}

export function feetInchesToCm(feet: number, inches: number): number {
  const totalInches = feetInchesToInches(feet, inches);
  return totalInches * CM_PER_INCH;
}

export function formatHeightDisplay(cm: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'si') {
    return `${Math.round(cm)} cm`;
  }
  const { feet, inches } = cmToFeetInches(cm);
  return `${feet}'${inches}"`;
}
