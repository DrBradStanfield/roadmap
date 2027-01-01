import * as z from './zod';
import { type MetricType, rangeFault, UNIT_DEFS } from './units';
import type { HealthInputs } from './types';
import { ALCOHOL_ANSWERS, SEXES } from './profile-codes';
import { IMPORT_LIMITS } from './import-hints';
import { latestDayOnEarth } from './record-time';
import { zod3Message } from './zod-message';
export { zod3Message } from './zod-message';
export { ESCALATION_KEY_OF, MEDICATION_KEYS, medicationSchema, screeningSchema, UNANSWERED_OF } from './upsert-schemas';
export { convertValidationErrorsToUnits } from './validation-units';

export const METRIC_TYPES = [
  'weight', 'waist',
  'hba1c', 'ldl', 'total_cholesterol', 'hdl', 'triglycerides',
  'systolic_bp', 'diastolic_bp', 'apob', 'creatinine', 'psa', 'lpa',
] as const;

export type MetricTypeValue = typeof METRIC_TYPES[number];

// Use UTC+14 for the latest valid year. Direct parses must track New Year in long-lived tabs.
// An invalid clock must not break checks that omit birth year.
const latestYear = (now: string | Date = new Date()) =>
  Number(latestDayOnEarth(Number.isNaN(new Date(now).getTime()) ? new Date() : now).slice(0, 4));
const notFutureYear = (year: number) => year <= latestYear();
export const BIRTH_YEAR_MIN = 1900;

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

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

// Use canonical units from UNIT_DEFS. BP uses mmHg, HbA1c uses mmol/mol (IFCC).
// LDL, HDL, total cholesterol and triglycerides use mmol/L.
export const healthInputSchema = z.object({
  heightCm: measure('height', 'Height'),
  sex: z.optional(z.enum(SEXES, { error: 'Please select male or female' })),

  weightKg: z.optional(measure('weight', 'Weight')),
  waistCm: z.optional(measure('waist', 'Waist')),

  birthYear: birthYearField(notFutureYear),
  birthMonth: z.optional(z.number().check(z.gte(1, 'Month must be between 1 and 12'), z.lte(12, 'Month must be between 1 and 12'))),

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
  // The eGFR printed by the lab, in mL/min/1.73m².
  labEgfr: z.optional(z.number().check(z.gte(1, 'eGFR must be at least 1 mL/min/1.73m²'), z.lte(200, 'eGFR must be at most 200 mL/min/1.73m²'))),
  labEgfrDate: z.optional(z.string().check(z.regex(ISO_DATE, 'eGFR date must be YYYY-MM-DD'))),
  labEgfrOutdated: z.optional(z.literal(true)),
  highPotassium: z.optional(z.literal(true)),
  alcohol: z.optional(z.enum(ALCOHOL_ANSWERS)),
});

let cached: { year: number; schema: typeof healthInputSchema } | undefined;
export function healthInputSchemaAt(now: string | Date) {
  const year = latestYear(now);
  if (cached?.year !== year) {
    const birthYear = birthYearField((value) => value <= year);
    cached = { year, schema: z.object({ ...healthInputSchema.shape, birthYear }) };
  }
  return cached.schema;
}

export type ValidatedHealthInputs = z.infer<typeof healthInputSchema>;

// Inherited keys such as constructor lack safeParse.
// Never catch that error as a validation failure. It would expose untrusted keys to the model.
function isInputFieldValid(key: string, value: unknown, schema = healthInputSchema): boolean {
  const shape = schema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean } }>;
  if (!Object.prototype.hasOwnProperty.call(shape, key)) return true;
  const field = shape[key];
  if (!field) throw new Error('Input field needs a schema');
  return field.safeParse(value).success;
}

// Unknown fields pass without validation.
export const inRange = (field: string, value: unknown): boolean => isInputFieldValid(field, value);

const FIELD_BOUNDS: Readonly<Record<string, { min: number; max: number }>> = Object.fromEntries(
  Object.entries(healthInputSchema.shape).flatMap(([field, schema]) => {
    const inner: z.core.$ZodType = schema instanceof z.ZodMiniOptional ? schema.def.innerType : schema;
    if (inner._zod.def.type !== 'number') return [];
    // An integer format alone leaves bounds at ±Infinity here.
    let min = -Infinity, max = Infinity;
    for (const { _zod: { def } } of inner._zod.def.checks ?? []) {
      const { check, value } = def as { check: string; value: number };
      if (check === 'greater_than') min = Math.max(min, value);
      else if (check === 'less_than') max = Math.min(max, value);
    }
    return [[field, { min, max }]];
  }),
);

export function fieldBounds(field: string): { min: number; max: number } | undefined {
  return Object.prototype.hasOwnProperty.call(FIELD_BOUNDS, field) ? FIELD_BOUNDS[field] : undefined;
}

// Preserve unknown fields such as unitSystem.
// One invalid value must never cost the whole record.
export function sanitizeInputs(inputs: Partial<HealthInputs>, schema = healthInputSchema): Partial<HealthInputs> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(inputs)) {
    if (isInputFieldValid(key, value, schema)) result[key] = value;
  }
  return result as Partial<HealthInputs>;
}

// Returns only schema field names (never unknown keys or values) so the list is safe to send to the model.
export function excludedInputFields(inputs: Partial<HealthInputs>, schema = healthInputSchema): string[] {
  return Object.entries(inputs)
    .filter(([key, value]) => value !== undefined && !isInputFieldValid(key, value, schema))
    .map(([key]) => key);
}

export const PRESSURE_ORDER = 'The top number (systolic) must be higher than the bottom number (diastolic).';

export function pressureInverted(systolic: number | undefined, diastolic: number | undefined): boolean {
  return systolic !== undefined && diastolic !== undefined && systolic <= diastolic;
}

// Dr Brad's rule applies to one same-day reading. Omit both values if systolic is at or below diastolic.
// An out-of-range value must never disqualify the other.
export function inputsPressureInverted(inputs: Partial<HealthInputs>): boolean {
  const { systolicBp, diastolicBp } = inputs;
  return isInputFieldValid('systolicBp', systolicBp) && isInputFieldValid('diastolicBp', diastolicBp)
    && pressureInverted(systolicBp, diastolicBp);
}

export const BIRTH_IN_FUTURE = 'Your birth month cannot be in the future.';

// Use after the web form restores the saved pair. BIRTH_IN_FUTURE is for refusal before edits.
export function birthRefusedMessage(year: number, month?: number): string {
  const name = month ? `${new Date(Date.UTC(2000, month - 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} ` : '';
  return `${name}${year} is in the future, so it was not saved.`;
}

// Compares against UTC+14 so no timezone's current month is rejected.
export function birthInFuture(year: number, month: number, now: string | Date): boolean {
  return `${year}-${String(month).padStart(2, '0')}` > latestDayOnEarth(now).slice(0, 7);
}

// The plan treats a missing birth month as January.
export function birthKept(inputs: Pick<Partial<HealthInputs>, 'birthYear' | 'birthMonth'>, now: string | Date): boolean {
  const { birthYear, birthMonth } = inputs;
  if (birthYear === undefined || !healthInputSchemaAt(now).shape.birthYear.safeParse(birthYear).success) return false;
  if (birthMonth === undefined) return true;
  return isInputFieldValid('birthMonth', birthMonth) && !birthInFuture(birthYear, birthMonth, now);
}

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

const storeNames = { apple_health: 'Apple Health', health_connect: 'Health Connect', fitbit: 'Fitbit' };
export type DeviceSource = keyof typeof storeNames;

export function healthStoreName(source: unknown): string | undefined {
  return typeof source === 'string' && Object.prototype.hasOwnProperty.call(storeNames, source) ? storeNames[source as DeviceSource] : undefined;
}

export const MEASUREMENT_SOURCES = [
  'manual',
  ...Object.keys(storeNames) as DeviceSource[],
  'lab_import',
  'lab_import_edited',  // LLM-extracted, then user-corrected at review
  'manual_correction',
  'health_records',     // Clinic lab result from Apple Health Records
] as const;
export type MeasurementSource = typeof MEASUREMENT_SOURCES[number];

// Audit state: entered-in-error is sticky.
export const MEASUREMENT_STATUS = ['active', 'entered-in-error'] as const;
export type MeasurementStatus = typeof MEASUREMENT_STATUS[number];

// Base64 images can exceed the text page limit.
export const labImportPageSchema = z.object({
  type: z.enum(['text', 'image']),
  content: z.string().check(z.minLength(1)),
  mimeType: z.optional(z.string()),
}).check(z.refine(page => page.type !== 'text' || page.content.length <= IMPORT_LIMITS.websiteTextPageChars, { message: 'Text page too long', path: ['content'] }));

export const labImportRequestSchema = z.object({
  inbox: z.optional(z.literal(true)),
  pages: z.array(labImportPageSchema).check(z.minLength(1), z.maxLength(100)),
  unitSystem: z.optional(z.enum(['si', 'conventional'])),
  // Widget supports filing each value on its own recordedAt date.
  ownDates: z.optional(z.literal(true)),
  // Widget prompts for the date of an undated previous column.
  undatedPrev: z.optional(z.literal(true)),
  // Widget displays refusedValues under "Not saved".
  refusedRows: z.optional(z.literal(true)),
});

export type LabImportRequest = z.infer<typeof labImportRequestSchema>;

export const DOCUMENT_TYPES = [
  'scan_result', 'clinic_letter', 'discharge_summary',
  'pathology_report', 'vaccination_record', 'other',
] as const;

export type DocumentType = typeof DOCUMENT_TYPES[number];

const siRange = (metric: MetricType) => {
  const { min, max } = UNIT_DEFS[metric].validationRange.si;
  return { min, max };
};

// Do not add unit-converted fields: float round-trips can push boundary values outside SI ranges.
const IDENTITY_FIELD_RANGES: Record<string, { min: number; max: number }> = {
  birthYear: { min: BIRTH_YEAR_MIN, get max() { return latestYear(); } },
  birthMonth: { min: 1, max: 12 },
  systolicBp: siRange('systolic_bp'),
  diastolicBp: siRange('diastolic_bp'),
  psa: siRange('psa'),
};

export function identityFieldRange(field: string): { min: number; max: number } | undefined {
  return Object.prototype.hasOwnProperty.call(IDENTITY_FIELD_RANGES, field) ? IDENTITY_FIELD_RANGES[field] : undefined;
}

// Pass measurements in canonical units. Null and undefined represent clears.
export function inputRangeFault(field: string, value: unknown): string | null {
  if (value == null || !Object.prototype.hasOwnProperty.call(healthInputSchema.shape, field)) return null;
  const parsed = healthInputSchema.shape[field as keyof typeof healthInputSchema.shape].safeParse(value, { error: zod3Message });
  return parsed.success ? null : parsed.error.issues[0]?.message ?? 'Out of range';
}

// For converted fields, rely on HTML bounds and server validation.
export function validateInputValue(
  field: string,
  value: number | undefined,
  now?: Date,
): number | undefined {
  if (value === undefined) return undefined;
  const range = field === 'birthYear' && now ? { min: BIRTH_YEAR_MIN, max: latestYear(now) } : IDENTITY_FIELD_RANGES[field];
  if (!range) return value;
  return rangeFault(range, value) ? undefined : value;
}

export function isBirthYearClearlyInvalid(value: number): boolean {
  const currentYear = new Date().getFullYear();
  return value > currentYear && String(Math.abs(Math.round(value))).length >= 4;
}
