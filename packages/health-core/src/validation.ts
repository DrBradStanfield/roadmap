import * as z from './zod';
import { type MetricType, rangeFault, UNIT_DEFS } from './units';
import type { HealthInputs } from './types';
import { ALCOHOL_ANSWERS, SEXES } from './profile-codes';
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
// A day that cannot be read falls back to the real one, so a check with no birth in it never throws.
const latestYear = (now: string | Date = new Date()) =>
  Number(latestDayOnEarth(Number.isNaN(new Date(now).getTime()) ? new Date() : now).slice(0, 4));
const notFutureYear = (year: number) => year <= latestYear();
/** The earliest birth year taken; the iPhone's picker copy is pinned by __fixtures__/shared-constants.json (US-25 AC42). */
export const BIRTH_YEAR_MIN = 1900;

/** What counts as a valid dated point (YYYY-MM-DD), shared with the server-side sanitizer. Lives
 *  here, not in measurement-history.ts, which imports this module through mappings.ts. */
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A measurement's schema: UNIT_DEFS' SI range and label, the one copy of those limits (A2-4). The
 *  refusal words: an excluded floor reads "above", a floor of 0 "positive", and five-digit limits take a comma. */
const measure = (metric: MetricType, name: string) => {
  const { validationRange: { si: { min, max, minExclusive } }, label: { si: unit } } = UNIT_DEFS[metric];
  const shown = (n: number) => (n >= 10_000 ? String(n).replace(/\B(?=(\d{3})+$)/g, ',') : String(n));
  const floor = minExclusive
    ? z.gt(min, `${name} must be above ${min}`)
    : z.gte(min, min === 0 ? `${name} must be positive` : `${name} must be at least ${shown(min)} ${unit}`);
  return z.number().check(floor, z.lte(max, `${name} must be at most ${shown(max)} ${unit}`));
};

const birthYearField = (check: (year: number) => boolean) => z.optional(z.number().check(
  z.gte(BIRTH_YEAR_MIN, `Birth year must be after ${BIRTH_YEAR_MIN}`),
  z.refine(check, 'Birth year cannot be in the future'),
));

/**
 * Schema for validating health inputs.
 *
 * ALL numeric values are in SI canonical units:
 *   height/waist: cm | weight: kg | BP: mmHg
 *   HbA1c: mmol/mol (IFCC) | lipids: mmol/L
 */
export const healthInputSchema = z.object({
  // Required fields
  heightCm: measure('height', 'Height'),
  // Optional (US-07 AC8): the plan works without it, minus what needs sex.
  sex: z.optional(z.enum(SEXES, { error: 'Please select male or female' })),

  // Optional body measurements
  weightKg: z.optional(measure('weight', 'Weight')),
  waistCm: z.optional(measure('waist', 'Waist')),

  // Optional birth info
  birthYear: birthYearField(notFutureYear),
  birthMonth: z.optional(z.number().check(z.gte(1, 'Month must be between 1 and 12'), z.lte(12, 'Month must be between 1 and 12'))),

  // Blood test values — SI canonical units
  hba1c: z.optional(measure('hba1c', 'HbA1c')),
  ldlC: z.optional(measure('ldl', 'LDL-c')),
  totalCholesterol: z.optional(measure('total_cholesterol', 'Total cholesterol')),
  hdlC: z.optional(measure('hdl', 'HDL')),
  triglycerides: z.optional(measure('triglycerides', 'Triglycerides')),
  apoB: z.optional(measure('apob', 'ApoB')),
  creatinine: z.optional(measure('creatinine', 'Creatinine')),
  psa: z.optional(measure('psa', 'PSA')),
  lpa: z.optional(measure('lpa', 'Lp(a)')),
  systolicBp: z.optional(measure('systolic_bp', 'Systolic BP')),
  diastolicBp: z.optional(measure('diastolic_bp', 'Diastolic BP')),
  // US-07 AC7: the lab's printed eGFR, mL/min/1.73m², and its day.
  labEgfr: z.optional(z.number().check(z.gte(1, 'eGFR must be at least 1 mL/min/1.73m²'), z.lte(200, 'eGFR must be at most 200 mL/min/1.73m²'))),
  labEgfrDate: z.optional(z.string().check(z.regex(ISO_DATE, 'eGFR date must be YYYY-MM-DD'))),
  labEgfrOutdated: z.optional(z.literal(true)),
  // US-60: the profile's alcohol answer. Absent: not answered.
  alcohol: z.optional(z.enum(ALCOHOL_ANSWERS)),
});

// Keep the exported schema live for direct parses. Reuse one schema for calls
// with a supplied clock so we don't rebuild the whole object on every keystroke.
let cached: { year: number; schema: typeof healthInputSchema } | undefined;
export function healthInputSchemaAt(now: string | Date) {
  const year = latestYear(now);
  if (cached?.year !== year) {
    const birthYear = birthYearField((value) => value <= year);
    cached = { year, schema: z.object({ ...healthInputSchema.shape, birthYear }) };
  }
  return cached.schema;
}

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
function isInputFieldValid(key: string, value: unknown, schema = healthInputSchema): boolean {
  const shape = schema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean } }>;
  return !Object.prototype.hasOwnProperty.call(shape, key) || shape[key].safeParse(value).success;
}

/** A value the input schema accepts for `field` (an unknown field passes), as `sanitizeInputs` keeps it. */
export const inRange = (field: string, value: unknown): boolean => isInputFieldValid(field, value);

/** Each numeric input's schema bounds, read once from the schema's checks. */
const FIELD_BOUNDS: Readonly<Record<string, { min: number; max: number }>> = Object.fromEntries(
  Object.entries(healthInputSchema.shape).flatMap(([field, schema]) => {
    const inner: z.core.$ZodType = schema instanceof z.ZodMiniOptional ? schema.def.innerType : schema;
    if (inner._zod.def.type !== 'number') return [];
    // Its floor and ceiling checks (z.gte / z.gt, z.lte / z.lt), inclusive or not, as zod reads a number's bounds.
    // Unlike classic's minValue/maxValue, an int format's safe-integer range is not folded in: no health input
    // has one today, and one added unbounded would read ±Infinity here, not ±2^53-1.
    let min = -Infinity, max = Infinity;
    for (const { _zod: { def } } of inner._zod.def.checks ?? []) {
      const { check, value } = def as { check: string; value: number };
      if (check === 'greater_than') min = Math.max(min, value);
      else if (check === 'less_than') max = Math.min(max, value);
    }
    return [[field, { min, max }]];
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
export function sanitizeInputs(inputs: Partial<HealthInputs>, schema = healthInputSchema): Partial<HealthInputs> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(inputs)) {
    if (isInputFieldValid(key, value, schema)) result[key] = value;
  }
  return result as Partial<HealthInputs>;
}

/**
 * The field names sanitizeInputs strips. Always schema field names (unknown
 * keys are never stripped), so they are safe to name to the model — the
 * invalid VALUES are not, and never appear here. A field with no value
 * (undefined) is not named: there is nothing the user entered.
 */
export function excludedInputFields(inputs: Partial<HealthInputs>, schema = healthInputSchema): string[] {
  return Object.entries(inputs)
    .filter(([key, value]) => value !== undefined && !isInputFieldValid(key, value, schema))
    .map(([key]) => key);
}

/** US-02 AC8: a blood pressure's top number is above its bottom one. */
export const PRESSURE_ORDER = 'The top number (systolic) must be higher than the bottom number (diastolic).';

/** A pair that cannot be measured, almost always a swapped entry. Half a pair is no pair. */
export function pressureInverted(systolic: number | undefined, diastolic: number | undefined): boolean {
  return systolic !== undefined && diastolic !== undefined && systolic <= diastolic;
}

/**
 * US-02 AC8 (Brad 2026-10-30): the inputs hold an inverted blood pressure the
 * plan must leave out. The pair is one reading, both halves from one day
 * (US-07 AC30). A half the schema refuses is no half: it cannot knock out the other.
 */
export function inputsPressureInverted(inputs: Partial<HealthInputs>): boolean {
  const { systolicBp, diastolicBp } = inputs;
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
  if (birthYear === undefined || !healthInputSchemaAt(now).shape.birthYear.safeParse(birthYear).success) return false;
  if (birthMonth === undefined) return true;
  return isInputFieldValid('birthMonth', birthMonth) && !birthInFuture(birthYear, birthMonth, now);
}

/**
 * Validate health inputs and return result. An inverted blood pressure from
 * one day is an error on both halves (US-02 AC8, `inputsPressureInverted`),
 * so every plan leaves both out, as it leaves out any field the schema refuses.
 * A birth month in the future is an error on the month (US-54 AC5b).
 */
export function validateHealthInputs(data: unknown, now: string | Date = new Date()): {
  success: boolean;
  data?: ValidatedHealthInputs;
  errors?: z.$ZodError;
} {
  const schema = healthInputSchemaAt(now);
  const result = schema.safeParse(data, { error: zod3Message });
  const inputs = (data ?? {}) as Partial<HealthInputs>;
  const pair = inputsPressureInverted(inputs)
    ? (['systolicBp', 'diastolicBp'] as const).map((field) => ({ code: 'custom' as const, path: [field], message: PRESSURE_ORDER, input: data }))
    : [];
  // As with the pair, a half the schema refuses is no half.
  const { birthYear, birthMonth } = inputs;
  const birth = birthYear !== undefined && birthMonth !== undefined
    && schema.shape.birthYear.safeParse(birthYear).success && isInputFieldValid('birthMonth', birthMonth)
    && birthInFuture(birthYear, birthMonth, now)
    ? [{ code: 'custom' as const, path: ['birthMonth'], message: BIRTH_IN_FUTURE, input: data }]
    : [];

  if (result.success && pair.length === 0 && birth.length === 0) {
    return { success: true, data: result.data };
  }

  return { success: false, errors: new z.$ZodError([...(result.error?.issues ?? []), ...pair, ...birth]) };
}

/**
 * Get human-readable error messages from validation result
 */
export function getValidationErrors(errors: z.$ZodError): Record<string, string> {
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
  recordedAt: z.optional(z.iso.datetime()), // defaults to now on server
  source: z.optional(z.enum(MEASUREMENT_SOURCES)), // defaults to 'manual' in DB
  externalId: z.optional(z.string().check(z.maxLength(200))), // external system ID (e.g. HealthKit sample UUID)
});

/**
 * Schema for updating profile demographics.
 * All fields are optional integers with the same encoding as the DB.
 */
export const profileUpdateSchema = z.object({
  sex: z.optional(z.number().check(z.int(), z.gte(1), z.lte(2))),
  birthYear: z.optional(z.number().check(
    z.int(),
    z.gte(BIRTH_YEAR_MIN, `Birth year must be after ${BIRTH_YEAR_MIN}`),
    z.refine(notFutureYear, 'Birth year cannot be in the future'),
  )),
  birthMonth: z.optional(z.number().check(z.int(), z.gte(1, 'Month must be between 1 and 12'), z.lte(12, 'Month must be between 1 and 12'))),
  unitSystem: z.optional(z.number().check(z.int(), z.gte(1), z.lte(2))),
  firstName: z.optional(z.string().check(z.maxLength(100))),
  lastName: z.optional(z.string().check(z.maxLength(100))),
  height: z.optional(z.number().check(z.gte(UNIT_DEFS.height.validationRange.si.min), z.lte(UNIT_DEFS.height.validationRange.si.max))),
});

// ---------------------------------------------------------------------------
// Lab Import schemas
// ---------------------------------------------------------------------------

/** A single page of content extracted client-side from a PDF, image or .docx.
 *  A text page stops at `websiteTextPageChars`, a backstop: the browser cuts a
 *  PDF page there and a .docx sooner. An image's base64 runs longer: no cap. */
export const labImportPageSchema = z.object({
  type: z.enum(['text', 'image']),
  content: z.string().check(z.minLength(1)),
  mimeType: z.optional(z.string()),
}).check(z.refine(page => page.type !== 'text' || page.content.length <= IMPORT_LIMITS.websiteTextPageChars, { message: 'Text page too long', path: ['content'] }));

/** Request body for POST /api/lab-import */
export const labImportRequestSchema = z.object({
  pages: z.array(labImportPageSchema).check(z.minLength(1), z.maxLength(100)),
  unitSystem: z.optional(z.enum(['si', 'conventional'])),
  /** Sent only by a widget that files a value on its own `recordedAt` (US-12 AC12). */
  ownDates: z.optional(z.literal(true)),
  /** Sent only by a widget that asks the user an undated previous column's day (US-12 AC14). */
  undatedPrev: z.optional(z.literal(true)),
  /** Sent only by a widget that lists `refusedValues` under "Not saved" (US-12 AC15). */
  refusedRows: z.optional(z.literal(true)),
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
/** A metric's SI bounds from UNIT_DEFS (A2-4), as a fresh plain range. */
const siRange = (metric: MetricType) => {
  const { min, max } = UNIT_DEFS[metric].validationRange.si;
  return { min, max };
};

const IDENTITY_FIELD_RANGES: Record<string, { min: number; max: number }> = {
  birthYear: { min: BIRTH_YEAR_MIN, get max() { return latestYear(); } },
  birthMonth: { min: 1, max: 12 },
  systolicBp: siRange('systolic_bp'),
  diastolicBp: siRange('diastolic_bp'),
  psa: siRange('psa'),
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
  now?: Date,
): number | undefined {
  if (value === undefined) return undefined;
  const range = field === 'birthYear' && now ? { min: BIRTH_YEAR_MIN, max: latestYear(now) } : IDENTITY_FIELD_RANGES[field];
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
