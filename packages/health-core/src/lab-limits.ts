// Store the printed bound in `value` and the symbol in `comparator`.
// Never show, store or send the representative used for grading.
import type { HealthInputs } from './types';
import {
  UNIT_DEFS, fromCanonicalValue, type MetricType, type UnitSystem, APOB_RISK_ENHANCING, APOB_THRESHOLDS, BP_THRESHOLDS,
  CREATININE_GRID_BANDS, EGFR_THRESHOLDS, HBA1C_THRESHOLDS, HDL_GRID_BANDS, HDL_THRESHOLDS, LDL_THRESHOLDS,
  LIPID_TREATMENT_TARGETS, LPA_THRESHOLDS, PSA_LINES, TOTAL_CHOLESTEROL_THRESHOLDS, TRIGLYCERIDES_THRESHOLDS,
  bpTargetFor,
} from './units';
import { formatDisplayValue, formatGradedReading } from './units-display';
import { fieldBounds, inRange } from './validation';

/** FHIR Quantity.comparator's codes, as the file stores them. */
export const COMPARATORS = ['<', '<=', '>', '>='] as const;
export type Comparator = (typeof COMPARATORS)[number];

export const isComparator = (v: unknown): v is Comparator => (COMPARATORS as readonly unknown[]).includes(v);

// Use ≤ and ≥ for display only, never in the file.
const SYMBOLS: Record<Comparator, string> = { '<': '<', '<=': '≤', '>': '>', '>=': '≥' };

export const comparatorSymbol = (comparator: Comparator): string => SYMBOLS[comparator];

export function withComparator(text: string, comparator?: Comparator | null): string {
  return comparator ? `${SYMBOLS[comparator]} ${text}` : text;
}

export function comparatorOf(row: { comparator?: unknown } | null | undefined): { comparator?: Comparator } {
  return isComparator(row?.comparator) ? { comparator: row.comparator } : {};
}

// Round away from the band so the shown limit is still true.
export function limitText(displayed: number, dp: number, comparator: Comparator): string {
  return withComparator(limitNumber(displayed, dp, comparator), comparator);
}

export function limitNumber(displayed: number, dp: number, comparator: Comparator): string {
  for (let places = dp; places <= dp + 4; places++) {
    const fixed = displayed.toFixed(places);
    if (Math.abs(Number(fixed) - displayed) <= 1e-9 * Math.max(1, Math.abs(displayed))) return fixed;
  }
  const size = Math.abs(displayed);
  const places = size < 0.1 ? Math.max(dp + 1, 1 - Math.floor(Math.log10(size))) : dp + 1;
  const scale = 10 ** places;
  const steps = Number((displayed * scale).toPrecision(12));
  const fixed = ((comparator === '<' || comparator === '<=' ? Math.ceil(steps) : Math.floor(steps)) / scale).toFixed(places);
  return places > dp + 1 ? fixed.replace(/0+$/, '') : fixed;
}

export function formatLimit(metric: MetricType, limit: Pick<InputLimit, 'comparator' | 'bound'>, system: UnitSystem): string {
  return limitText(fromCanonicalValue(metric, limit.bound, system), UNIT_DEFS[metric].decimalPlaces[system], limit.comparator);
}

export function formatValue(metric: MetricType, value: number, system: UnitSystem, comparator?: Comparator | null): string {
  return comparator ? formatLimit(metric, { comparator, bound: value }, system) : formatDisplayValue(metric, value, system);
}

export function formatGradedOrLimit(metric: MetricType, value: number, system: UnitSystem, comparator?: Comparator | null): string {
  return comparator ? formatLimit(metric, { comparator, bound: value }, system) : formatGradedReading(metric, value, system);
}

const PRINTED: Record<string, Comparator> = { '<': '<', '>': '>', '≤': '<=', '≥': '>=' };

// The caller must check whether the rest is a number.
export function readPrintedLimit(text: string): { comparator: Comparator; rest: string } | null {
  const m = /^\s*([<>≤≥])\s*([^<>≤≥=]*)$/.exec(text);
  const comparator = m?.[1] && PRINTED[m[1]];
  return comparator && m?.[2]?.trim() ? { comparator, rest: m[2] } : null;
}

// In "3.1 < 4.0" the second number is the target. Never read it as the result.
export function resultBeforeLimit(text: string): string | null {
  return /^\s*([+-]?\d[\d.,]*)\s*[<>≤≥]\s*\d[\d.,]*\s*$/.exec(text)?.[1] ?? null;
}

// Only the printed symbol sets the comparator. Ignore any code the model sends.
export function withPrintedLimit(row: unknown): unknown {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) return row;
  const { comparator: _sent, ...rest } = row as Record<string, unknown>;
  const text = typeof rest.value === 'string' ? rest.value : '';
  const limit = readPrintedLimit(text);
  return limit ? { ...rest, value: limit.rest, comparator: limit.comparator } : { ...rest, value: resultBeforeLimit(text) ?? rest.value };
}

// The reader mixed two numbers. Offer the result for checking.
export function recoveredConfidence(raw: unknown, read: unknown): { confidence?: 'medium' | 'low' } {
  const value = (raw as { value?: unknown } | null)?.value;
  const low = (read as { confidence?: unknown } | null)?.confidence === 'low';
  return typeof value === 'string' && resultBeforeLimit(value) !== null ? { confidence: low ? 'low' : 'medium' } : {};
}

// A limit matching the printed range on the same side may be the target.
export function limitAtItsBound(row: { value: number; comparator?: Comparator | undefined; referenceLow?: number | null | undefined; referenceHigh?: number | null | undefined }): { confidence?: 'low' } {
  const bound = row.comparator === '<' || row.comparator === '<=' ? row.referenceHigh : row.comparator ? row.referenceLow : undefined;
  return typeof bound === 'number' && bound === row.value ? { confidence: 'low' } : {};
}

export type LimitField = 'hba1c' | 'ldlC' | 'totalCholesterol' | 'hdlC' | 'triglycerides' | 'apoB' | 'creatinine'
  | 'psa' | 'lpa' | 'systolicBp' | 'diastolicBp' | 'labEgfr';

const values = (o: object): number[] => Object.values(o).flatMap((v) => (typeof v === 'number' ? [v] : values(v as object)));

// Include every plan cutoff in canonical units across all sexes and treatment states.
// Never derive non-HDL from a limit. The plan grades creatinine only through eGFR.
export const LIMIT_CUTOFFS: Readonly<Record<LimitField, readonly number[]>> = {
  hba1c: values(HBA1C_THRESHOLDS),
  ldlC: [...values(LDL_THRESHOLDS), LIPID_TREATMENT_TARGETS.ldlMmol],
  totalCholesterol: values(TOTAL_CHOLESTEROL_THRESHOLDS),
  hdlC: values(HDL_THRESHOLDS),
  triglycerides: [TRIGLYCERIDES_THRESHOLDS.borderline, TRIGLYCERIDES_THRESHOLDS.veryHigh],
  apoB: [...values(APOB_THRESHOLDS), LIPID_TREATMENT_TARGETS.apobGl, APOB_RISK_ENHANCING],
  creatinine: [],
  psa: [PSA_LINES.under70, PSA_LINES.from70],
  lpa: values(LPA_THRESHOLDS),
  systolicBp: [BP_THRESHOLDS.stage1Sys, BP_THRESHOLDS.stage2Sys, BP_THRESHOLDS.crisisSys, bpTargetFor(undefined), bpTargetFor(65)],
  diastolicBp: [BP_THRESHOLDS.stage1Dia, BP_THRESHOLDS.stage2Dia, BP_THRESHOLDS.crisisDia],
  labEgfr: [EGFR_THRESHOLDS.mildlyDecreased],
};

// Tile words and grid colours require the limit to decide these cutoffs too.
export const LIMIT_LABEL_CUTOFFS: Readonly<Record<LimitField, readonly number[]>> = {
  hba1c: values(HBA1C_THRESHOLDS),
  ldlC: values(LDL_THRESHOLDS),
  totalCholesterol: values(TOTAL_CHOLESTEROL_THRESHOLDS),
  hdlC: values(HDL_GRID_BANDS),
  triglycerides: [TRIGLYCERIDES_THRESHOLDS.borderline, TRIGLYCERIDES_THRESHOLDS.high],
  apoB: values(APOB_THRESHOLDS),
  creatinine: values(CREATININE_GRID_BANDS),
  psa: [PSA_LINES.under70, PSA_LINES.from70],
  lpa: values(LPA_THRESHOLDS),
  systolicBp: [BP_THRESHOLDS.elevatedSys, bpTargetFor(undefined), bpTargetFor(65)],
  diastolicBp: [BP_THRESHOLDS.stage1Dia],
  labEgfr: values(EGFR_THRESHOLDS),
};

export const isLimitField = (field: string | undefined): field is LimitField => field !== undefined && Object.prototype.hasOwnProperty.call(LIMIT_CUTOFFS, field);

const SI_PLACES: Readonly<Record<LimitField, number>> = {
  hba1c: UNIT_DEFS.hba1c.decimalPlaces.si, ldlC: UNIT_DEFS.ldl.decimalPlaces.si, totalCholesterol: UNIT_DEFS.total_cholesterol.decimalPlaces.si,
  hdlC: UNIT_DEFS.hdl.decimalPlaces.si, triglycerides: UNIT_DEFS.triglycerides.decimalPlaces.si, apoB: UNIT_DEFS.apob.decimalPlaces.si,
  creatinine: UNIT_DEFS.creatinine.decimalPlaces.si, psa: UNIT_DEFS.psa.decimalPlaces.si, lpa: UNIT_DEFS.lpa.decimalPlaces.si,
  systolicBp: UNIT_DEFS.systolic_bp.decimalPlaces.si, diastolicBp: UNIT_DEFS.diastolic_bp.decimalPlaces.si, labEgfr: 0,
};

export function limitSIText(field: LimitField, limit: Pick<InputLimit, 'comparator' | 'bound'>): string {
  return limitText(limit.bound, SI_PLACES[field], limit.comparator);
}

// Never return the representative for a lab eGFR limit.
// Withhold the adult reading for a known minor.
export function egfrAsPrinted(inputs: Pick<Partial<HealthInputs>, 'limits'>, adult: { eGFR?: number } | null | undefined): number | string | undefined {
  const limit = inputs.limits?.labEgfr;
  return limit ? (adult ? limitSIText('labEgfr', limit) : undefined) : adult?.eGFR;
}

export function limitLabelValue(field: LimitField, comparator: Comparator, bound: number, line?: number): number | null {
  const value = limitRepresentative(field, comparator, bound, line);
  return field === 'psa' || (value !== null && bandDecides(LIMIT_LABEL_CUTOFFS[field], comparator, bound)) ? value : null;
}

export function bandDecides(cutoffs: readonly number[], comparator: Comparator, bound: number): boolean {
  switch (comparator) {
    case '<': return cutoffs.every((c) => c >= bound);
    case '<=': return cutoffs.every((c) => c > bound);
    case '>': return cutoffs.every((c) => c <= bound);
    case '>=': return cutoffs.every((c) => c < bound);
  }
}

const insideStep = (bound: number) => Math.max(1e-6, Math.abs(bound) * 1e-6);

// Dr Brad’s rule is "grade only when certain".
// Never show, store or send the number used to grade a limit.
export function certainValue(lines: readonly number[], comparator: Comparator | undefined, bound: number): number | null {
  if (!comparator) return bound;
  if (!Number.isFinite(bound) || !bandDecides(lines, comparator, bound)) return null;
  return comparator === '<' || comparator === '<=' ? bound - insideStep(bound) : bound + insideStep(bound);
}

export function referenceGradeValue(limit: Pick<InputLimit, 'comparator' | 'bound'>, referenceLow?: number | null, referenceHigh?: number | null): number | null {
  // A zero bound is no cutoff. CRP’s "0-5" must not leave every "< x" undecided.
  // A negative bound is a cutoff, as in base excess "-2 to 2".
  const cutoffs = [referenceLow, referenceHigh].filter((c): c is number => typeof c === 'number' && Number.isFinite(c) && c !== 0);
  return certainValue(cutoffs, limit.comparator, limit.bound);
}

// Stay strictly inside the band so rounding cannot move the grade across the bound.
export function limitRepresentative(field: LimitField, comparator: Comparator, bound: number, line?: number): number | null {
  if (!Number.isFinite(bound)) return null;
  if (field === 'psa') {
    if (line === undefined || !(comparator === '>=' ? bound >= line : bandDecides([line], comparator, bound))) return null;
  } else if (!bandDecides(LIMIT_CUTOFFS[field], comparator, bound)) return null;
  const { min, max } = fieldBounds(field)!;
  const below = comparator === '<' || comparator === '<=';
  const value = below ? (min + bound) / 2 : (bound + max) / 2;
  const inBand = below ? value < bound : value > bound;
  return inBand && inRange(field, value) ? value : null;
}

export interface InputLimit {
  comparator: Comparator;
  // The printed bound in canonical units. The only number a surface shows.
  bound: number;
  graded: boolean;
}

export type InputLimits = Partial<Record<LimitField, InputLimit>>;

// Clear the old limit so a typed value is never marked as a limit.
export function withRowValue<T extends Partial<HealthInputs>>(inputs: T, field: keyof HealthInputs, value: number, comparator?: Comparator | null, psaLine?: number): T {
  const { limits, [field]: _f, ...others } = inputs as Record<string, unknown>;
  const rest = withoutLimit(limits as InputLimits | undefined, field);
  if (!comparator || !isLimitField(field)) return { ...others, ...rest, [field]: value } as T;
  const representative = limitRepresentative(field, comparator, value, psaLine);
  return {
    ...others,
    ...(representative === null ? {} : { [field]: representative }),
    limits: { ...rest.limits, [field]: { comparator, bound: value, graded: representative !== null } },
  } as T;
}

// Spread only over inputs that omit `limits`.
export function withoutLimit(limits: InputLimits | undefined, field: string): { limits?: InputLimits } {
  const { [field as LimitField]: _dropped, ...rest } = limits ?? {};
  return Object.keys(rest).length ? { limits: rest } : {};
}

export function dropLimits(inputs: Record<string, unknown>, fields: Iterable<string>): void {
  for (const field of fields) {
    const { limits } = withoutLimit(inputs.limits as InputLimits | undefined, field);
    if (limits) inputs.limits = limits; else delete inputs.limits;
  }
}

export function limitOf(inputs: Pick<Partial<HealthInputs>, 'limits'> | undefined, field: string | undefined): InputLimit | undefined {
  return isLimitField(field) ? inputs?.limits?.[field] : undefined;
}

export const LIMIT_NOT_GRADED = 'Printed as a limit, so the plan cannot grade it against its cutoff.';

export function uploadLimitUngraded(value: { comparator?: Comparator; field?: string | undefined; valueSI?: number; value?: number; referenceLow?: number | null | undefined; referenceHigh?: number | null | undefined }): boolean {
  if (!value.comparator) return false;
  const bound = value.valueSI ?? value.value ?? NaN;
  if (value.field === 'psa') return [PSA_LINES.under70, PSA_LINES.from70].some((line) => limitRepresentative('psa', value.comparator!, bound, line) === null);
  if (value.field && isLimitField(value.field)) return limitRepresentative(value.field, value.comparator, bound) === null;
  return referenceGradeValue({ comparator: value.comparator, bound }, value.referenceLow, value.referenceHigh) === null;
}
