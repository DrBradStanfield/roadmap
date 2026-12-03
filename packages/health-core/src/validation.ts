import * as z from './zod';
import { rangeFault, UNIT_DEFS } from './units';
import { ALCOHOL_ANSWERS, SEXES, type HealthInputs } from './types';
import { IMPORT_LIMITS } from './import-hints';
import { latestDayOnEarth } from './merge';
import { zod3Message } from './zod-message';
export { zod3Message } from './zod-message';
export { ESCALATION_KEY_OF, MEDICATION_KEYS, medicationSchema, screeningSchema, UNANSWERED_OF } from './upsert-schemas';
export { convertValidationErrorsToUnits } from './validation-units';

/**
 * Valid metric types for a measurement row in the roadmap file.
 */
export const METRIC_TYPES = [
  'weight', 'waist',
  'hba1c', 'ldl', 'total_cholesterol', 'hdl', 'triglycerides',
  'systolic_bp', 'diastolic_bp', 'apob', 'creatinine', 'psa', 'lpa',
] as const;

export type MetricTypeValue = typeof METRIC_TYPES[number];

/** This year in the zone furthest ahead (UTC+14), as `birthInFuture` judges the
 *  month. Read at each check, so a tab or server left running across New Year
 *  takes the new year. */
const latestYear = () => Number(latestDayOnEarth(new Date()).slice(0, 4));
const notFutureYear = (year: number) => year <= latestYear();
/** The earliest birth year taken; the iPhone's picker copy is pinned by __fixtures__/shared-constants.json (US-25 AC42). */
export const BIRTH_YEAR_MIN = 1900;

/** What counts as a valid dated point (YYYY-MM-DD), shared with the server-side sanitizer. Lives
 *  here, not in measurement-history.ts, which imports this module through mappings.ts. */
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A body measurement's schema: UNIT_DEFS' SI range and label, the one copy of those limits (A2-4). */
const bodyMeasure = (metric: 'height' | 'weight' | 'waist', name: string) => {
  const { validationRange: { si: { min, max } }, label: { si: unit } } = UNIT_DEFS[metric];
  return z.number().min(min, `${name} must be at least ${min} ${unit}`).max(max, `${name} must be at most ${max} ${unit}`);
};

/**
 * Schema for validating health inputs.
 *
 * ALL numeric values are in SI canonical units:
 *   height/waist: cm | weight: kg | BP: mmHg
 *   HbA1c: mmol/mol (IFCC) | lipids: mmol/L
 */
export const healthInputSchema = z.object({
  // Required fields
  heightCm: bodyMeasure('height', 'Height'),
  // Optional (US-07 AC8): the plan works without it, minus what needs sex.
  sex: z.enum(SEXES, { error: 'Please select male or female' }).optional(),

  // Optional body measurements
  weightKg: bodyMeasure('weight', 'Weight').optional(),
  waistCm: bodyMeasure('waist', 'Waist').optional(),

  // Optional birth info
  birthYear: z
    .number()
    .min(BIRTH_YEAR_MIN, `Birth year must be after ${BIRTH_YEAR_MIN}`)
    .refine(notFutureYear, 'Birth year cannot be in the future')
    .optional(),
  birthMonth: z
    .number()
    .min(1, 'Month must be between 1 and 12')
    .max(12, 'Month must be between 1 and 12')
    .optional(),

  // Blood test values — SI canonical units
  hba1c: z
    .number()
    .min(9, 'HbA1c must be at least 9 mmol/mol')
    .max(195, 'HbA1c must be at most 195 mmol/mol')
    .optional(),
  ldlC: z
    .number()
    .gt(0, 'LDL-c must be above 0')
    .max(12.9, 'LDL-c must be at most 12.9 mmol/L')
    .optional(),
  totalCholesterol: z
    .number()
    .gt(0, 'Total cholesterol must be above 0')
    .max(15, 'Total cholesterol must be at most 15 mmol/L')
    .optional(),
  hdlC: z
    .number()
    .gt(0, 'HDL must be above 0')
    .max(5.2, 'HDL must be at most 5.2 mmol/L')
    .optional(),
  triglycerides: z
    .number()
    .gt(0, 'Triglycerides must be above 0')
    .max(22.6, 'Triglycerides must be at most 22.6 mmol/L')
    .optional(),
  apoB: z
    .number()
    .gt(0, 'ApoB must be above 0')
    .max(3, 'ApoB must be at most 3 g/L')
    .optional(),
  creatinine: z
    .number()
    .min(10, 'Creatinine must be at least 10 µmol/L')
    .max(2650, 'Creatinine must be at most 2650 µmol/L')
    .optional(),
  psa: z
    .number()
    .min(0, 'PSA must be positive')
    .max(10000, 'PSA must be at most 10,000 ng/mL')
    .optional(),
  lpa: z
    .number()
    .min(0, 'Lp(a) must be positive')
    .max(750, 'Lp(a) must be at most 750 nmol/L')
    .optional(),
  systolicBp: z
    .number()
    .min(60, 'Systolic BP must be at least 60 mmHg')
    .max(250, 'Systolic BP must be at most 250 mmHg')
    .optional(),
  diastolicBp: z
    .number()
    .min(40, 'Diastolic BP must be at least 40 mmHg')
    .max(150, 'Diastolic BP must be at most 150 mmHg')
    .optional(),
  // US-07 AC7: the lab's printed eGFR, mL/min/1.73m², and its day.
  labEgfr: z
    .number()
    .min(1, 'eGFR must be at least 1 mL/min/1.73m²')
    .max(200, 'eGFR must be at most 200 mL/min/1.73m²')
    .optional(),
  labEgfrDate: z.string().regex(ISO_DATE, 'eGFR date must be YYYY-MM-DD').optional(),
  labEgfrOutdated: z.literal(true).optional(),
  // US-60: the profile's alcohol answer. Absent: not answered.
  alcohol: z.enum(ALCOHOL_ANSWERS).optional(),
});

/**
 * Type inferred from the schema
 */
export type ValidatedHealthInputs = z.infer<typeof healthInputSchema>;

/**
 * True when the field is unknown to the schema, or its value satisfies it.
 *
 * Own-properties only: `key in shape` walks the prototype chain, so a payload
 * carrying `__proto__` (an OWN key after JSON.parse) or `constructor` resolved
 * to an Object.prototype member with no `.safeParse` and threw. Not guarded
 * with try/catch — that would let such a key fall through as "invalid" and be
 * named in excludedFields, breaking the schema-names-only invariant.
 */
function isInputFieldValid(key: string, value: unknown): boolean {
  const shape = healthInputSchema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean } }>;
  return !Object.prototype.hasOwnProperty.call(shape, key) || shape[key].safeParse(value).success;
}

/** A value the input schema accepts for `field` (an unknown field passes), as `sanitizeInputs` keeps it. */
export const inRange = (field: string, value: unknown): boolean => isInputFieldValid(field, value);

/** Each numeric input's schema bounds (`minValue`, `maxValue`), read once from the schema. */
const FIELD_BOUNDS: Readonly<Record<string, { min: number; max: number }>> = Object.fromEntries(
  Object.entries(healthInputSchema.shape).flatMap(([field, schema]) => {
    const inner = (schema instanceof z.ZodOptional ? schema.unwrap() : schema) as unknown;
    return inner instanceof z.ZodNumber ? [[field, { min: inner.minValue ?? -Infinity, max: inner.maxValue ?? Infinity }]] : [];
  }),
);

/** A numeric input's schema bounds, or undefined for a field that is not a number. */
export function fieldBounds(field: string): { min: number; max: number } | undefined {
  return Object.prototype.hasOwnProperty.call(FIELD_BOUNDS, field) ? FIELD_BOUNDS[field] : undefined;
}

/**
 * Sanitize inputs against the Zod schema (single source of truth).
 * Validates each field individually — invalid fields are stripped,
 * unknown fields (e.g. unitSystem) pass through unchanged.
 *
 * Every caller sits on an untrusted boundary — localStorage, the user's own
 * cloud file, a client-supplied chat payload. One bad number must cost its own
 * field, never the whole record.
 */
export function sanitizeInputs(inputs: Partial<HealthInputs>): Partial<HealthInputs> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(inputs)) {
    if (isInputFieldValid(key, value)) result[key] = value;
  }
  return result as Partial<HealthInputs>;
}

/**
 * The field names sanitizeInputs strips. Always schema field names (unknown
 * keys are never stripped), so they are safe to name to the model — the
 * invalid VALUES are not, and never appear here. A field with no value
 * (undefined) is not named: there is nothing the user entered.
 */
export function excludedInputFields(inputs: Partial<HealthInputs>): string[] {
  return Object.entries(inputs)
    .filter(([key, value]) => value !== undefined && !isInputFieldValid(key, value))
    .map(([key]) => key);
}

/** US-02 AC8: a blood pressure's top number is above its bottom one. */
export const PRESSURE_ORDER = 'The top number (systolic) must be higher than the bottom number (diastolic).';

/** A pair that cannot be measured, almost always a swapped entry. Half a pair is no pair. */
export function pressureInverted(systolic: number | undefined, diastolic: number | undefined): boolean {
  return systolic !== undefined && diastolic !== undefined && systolic <= diastolic;
}

/** The day (YYYY-MM-DD) each blood pressure half was measured; null or absent is unknown, e.g. a typed draft. */
export type PressureDays = { systolicBp?: string | null; diastolicBp?: string | null };

/**
 * US-02 AC8 (Brad 2026-10-30): the inputs hold an inverted blood pressure the
 * plan must leave out. The pair is judged as one reading, so halves from two
 * known, different days are not judged. A half the schema refuses is no half:
 * it cannot knock out the other.
 */
export function inputsPressureInverted(inputs: Partial<HealthInputs>, days: PressureDays = {}): boolean {
  const { systolicBp, diastolicBp } = inputs;
  if (days.systolicBp && days.diastolicBp && days.systolicBp !== days.diastolicBp) return false;
  return isInputFieldValid('systolicBp', systolicBp) && isInputFieldValid('diastolicBp', diastolicBp)
    && pressureInverted(systolicBp, diastolicBp);
}

/** US-54 AC5b. */
export const BIRTH_IN_FUTURE = 'Your birth month cannot be in the future.';

/**
 * US-54 AC5b: what the web says under Birth Month after a save refused a
 * birth month. The iPhone and the agents refuse before anything changes and
 * say BIRTH_IN_FUTURE; the web has already put the record's pair back in the
 * form, so it names what it did not save.
 */
export function birthRefusedMessage(year: number, month?: number): string {
  const name = month ? `${new Date(Date.UTC(2000, month - 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} ` : '';
  return `${name}${year} is in the future, so it was not saved.`;
}

/**
 * US-54 AC5b: a birth month after this one. "This month" is the one the zone
 * furthest ahead (UTC+14) is in, so no one's own month is refused.
 */
export function birthInFuture(year: number, month: number, now: string | Date): boolean {
  return `${year}-${String(month).padStart(2, '0')}` > latestDayOnEarth(now).slice(0, 7);
}

/**
 * The birth date the plan keeps: a year the schema takes, alone (the plan
 * reads January) or with a month the schema takes that is not in the future
 * (US-54 AC5b). The form's birth step is answered by it (US-62 AC13).
 */
export function birthKept(inputs: Pick<Partial<HealthInputs>, 'birthYear' | 'birthMonth'>, now: string | Date = new Date()): boolean {
  const { birthYear, birthMonth } = inputs;
  if (birthYear === undefined || !isInputFieldValid('birthYear', birthYear)) return false;
  if (birthMonth === undefined) return true;
  return isInputFieldValid('birthMonth', birthMonth) && !birthInFuture(birthYear, birthMonth, now);
}

/**
 * Validate health inputs and return result. An inverted blood pressure from
 * one day is an error on both halves (US-02 AC8, `inputsPressureInverted`),
 * so every plan leaves both out, as it leaves out any field the schema refuses.
 * A birth month in the future is an error on the month (US-54 AC5b).
 */
export function validateHealthInputs(data: unknown, days?: PressureDays, now: string | Date = new Date()): {
  success: boolean;
  data?: ValidatedHealthInputs;
  errors?: z.ZodError;
} {
  const result = healthInputSchema.safeParse(data, { error: zod3Message });
  const inputs = (data ?? {}) as Partial<HealthInputs>;
  const pair = inputsPressureInverted(inputs, days)
    ? (['systolicBp', 'diastolicBp'] as const).map((field) => ({ code: 'custom' as const, path: [field], message: PRESSURE_ORDER, input: data }))
    : [];
  // As with the pair, a half the schema refuses is no half.
  const { birthYear, birthMonth } = inputs;
  const birth = birthYear !== undefined && birthMonth !== undefined
    && isInputFieldValid('birthYear', birthYear) && isInputFieldValid('birthMonth', birthMonth)
    && !birthKept(inputs, now)
    ? [{ code: 'custom' as const, path: ['birthMonth'], message: BIRTH_IN_FUTURE, input: data }]
    : [];

  if (result.success && pair.length === 0 && birth.length === 0) {
    return { success: true, data: result.data };
  }

  return { success: false, errors: new z.ZodError([...(result.error?.issues ?? []), ...pair, ...birth]) };
}

/**
 * Get human-readable error messages from validation result
 */
export function getValidationErrors(errors: z.ZodError): Record<string, string> {
  const errorMap: Record<string, string> = {};

  for (const issue of errors.issues) {
    const path = issue.path.join('.');
    if (!errorMap[path]) {
      errorMap[path] = issue.message;
    }
  }

  return errorMap;
}

/**
 * Valid measurement sources for a measurement row in the roadmap file.
 * Tracks where the measurement came from (for Apple HealthKit deduplication, etc.)
 */
export const MEASUREMENT_SOURCES = [
  'manual',
  'apple_health',
  'fitbit',
  'lab_import',
  'lab_import_edited',  // LLM-extracted then user-corrected at review time
  'manual_correction',  // A correction row (correctsId set) written by record-edits.ts
  'health_records',     // A lab result a clinic sent to Apple Health Records (US-72)
] as const;
export type MeasurementSource = typeof MEASUREMENT_SOURCES[number];

/** FHIR-style status for the row's audit state: entered-in-error is sticky (docs/reference.md, FHIR rows). */
export const MEASUREMENT_STATUS = ['active', 'entered-in-error'] as const;
export type MeasurementStatus = typeof MEASUREMENT_STATUS[number];

/**
 * Schema for a single measurement record (used by API endpoints).
 * Value is always in SI canonical units.
 */
export const measurementSchema = z.object({
  metricType: z.enum(METRIC_TYPES),
  value: z.number(),
  recordedAt: z.iso.datetime().optional(), // defaults to now on server
  source: z.enum(MEASUREMENT_SOURCES).optional(), // defaults to 'manual' in DB
  externalId: z.string().max(200).optional(), // external system ID (e.g. HealthKit sample UUID)
});

/**
 * Schema for updating profile demographics.
 * All fields are optional integers with the same encoding as the DB.
 */
export const profileUpdateSchema = z.object({
  sex: z.number().int().min(1).max(2).optional(),
  birthYear: z
    .number()
    .int()
    .min(BIRTH_YEAR_MIN, `Birth year must be after ${BIRTH_YEAR_MIN}`)
    .refine(notFutureYear, 'Birth year cannot be in the future')
    .optional(),
  birthMonth: z
    .number()
    .int()
    .min(1, 'Month must be between 1 and 12')
    .max(12, 'Month must be between 1 and 12')
    .optional(),
  unitSystem: z.number().int().min(1).max(2).optional(),
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  height: z.number().min(50).max(250).optional(),
});

// ---------------------------------------------------------------------------
// Lab Import schemas
// ---------------------------------------------------------------------------

/** A single page of content extracted client-side from a PDF, image or .docx.
 *  A text page stops at `websiteTextPageChars`, a backstop: the browser cuts a
 *  PDF page there and a .docx sooner. An image's base64 runs longer: no cap. */
export const labImportPageSchema = z.object({
  type: z.enum(['text', 'image']),
  content: z.string().min(1),
  mimeType: z.string().optional(),
}).refine(page => page.type !== 'text' || page.content.length <= IMPORT_LIMITS.websiteTextPageChars, { message: 'Text page too long', path: ['content'] });

/** Request body for POST /api/lab-import */
export const labImportRequestSchema = z.object({
  pages: z.array(labImportPageSchema).min(1).max(100),
  unitSystem: z.enum(['si', 'conventional']).optional(),
  /** Sent only by a widget that files a value on its own `recordedAt` (US-12 AC12). */
  ownDates: z.literal(true).optional(),
  /** Sent only by a widget that asks the user an undated previous column's day (US-12 AC14). */
  undatedPrev: z.literal(true).optional(),
  /** Sent only by a widget that lists `refusedValues` under "Not saved" (US-12 AC15). */
  refusedRows: z.literal(true).optional(),
});

export type LabImportRequest = z.infer<typeof labImportRequestSchema>;

// ---------------------------------------------------------------------------
// Health document schemas
// ---------------------------------------------------------------------------

export const DOCUMENT_TYPES = [
  'scan_result', 'clinic_letter', 'discharge_summary',
  'pathology_report', 'vaccination_record', 'other',
] as const;

export type DocumentType = typeof DOCUMENT_TYPES[number];

// ---------------------------------------------------------------------------
// Client-side input validation (identity fields only — no unit conversion)
// ---------------------------------------------------------------------------

/**
 * Ranges for fields WITHOUT unit conversion (same units in both SI and conventional).
 * These are safe to validate directly against the stored value.
 *
 * Unit-conversion fields (weight, height, blood tests, etc.) are NOT included
 * because float precision from toCanonical/fromCanonical round-trips can push
 * boundary values slightly outside SI ranges, causing false rejections.
 */
const IDENTITY_FIELD_RANGES: Record<string, { min: number; max: number }> = {
  birthYear: { min: BIRTH_YEAR_MIN, get max() { return latestYear(); } },
  birthMonth: { min: 1, max: 12 },
  systolicBp: { min: 60, max: 250 },
  diastolicBp: { min: 40, max: 150 },
  psa: { min: 0, max: 10000 },
};

/**
 * Validate a numeric input value for a given field.
 * Returns the value if valid (or if the field has no known range),
 * or undefined if out of range.
 *
 * Only validates fields without unit conversion (birthYear, BP, PSA).
 * Unit-conversion fields should rely on HTML min/max + server-side Zod.
 */
/** The range of a profile or first-time field the unit tables do not hold (birth year 1900 to this year). */
export function identityFieldRange(field: string): { min: number; max: number } | undefined {
  return Object.prototype.hasOwnProperty.call(IDENTITY_FIELD_RANGES, field) ? IDENTITY_FIELD_RANGES[field] : undefined;
}

/** Why a form value (canonical units) is out of its range ("Height must be at
 *  least 50 cm"), or null; a field the schema does not know, or a clear, has
 *  none (US-02 AC5). The web store's profile save and the first-time fields'
 *  save both refuse by it. */
export function inputRangeFault(field: string, value: unknown): string | null {
  if (value == null || !Object.prototype.hasOwnProperty.call(healthInputSchema.shape, field)) return null;
  const parsed = healthInputSchema.shape[field as keyof typeof healthInputSchema.shape].safeParse(value, { error: zod3Message });
  return parsed.success ? null : parsed.error.issues[0]?.message ?? 'Out of range';
}

export function validateInputValue(
  field: string,
  value: number | undefined,
): number | undefined {
  if (value === undefined) return undefined;
  const range = IDENTITY_FIELD_RANGES[field];
  if (!range) return value; // Unknown field — pass through
  return rangeFault(range, value) ? undefined : value;
}

/**
 * Guard for birth year onChange: reject values that are clearly invalid
 * even mid-typing. A 4+ digit number exceeding the current year is never valid.
 * Shorter numbers (1-3 digits) are allowed because the user may still be typing.
 */
export function isBirthYearClearlyInvalid(value: number): boolean {
  const currentYear = new Date().getFullYear();
  return value > currentYear && String(Math.abs(Math.round(value))).length >= 4;
}
