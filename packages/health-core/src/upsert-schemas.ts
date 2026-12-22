import * as z from './zod';

export const MEDICATION_KEYS = [
  'statin', 'ezetimibe', 'statin_escalation', 'pcsk9i', 'bempedoic_acid',
  'glp1', 'glp1_escalation', 'sglt2i', 'metformin',
] as const;

/** An escalation key answers "tried a higher dose or a switch?", not a medication. */
export const ESCALATION_KEY_OF = { statin: 'statin_escalation', glp1: 'glp1_escalation' } as const;

// A row is never removed. Undo writes the unanswered value for a key that had no row.
export const UNANSWERED_OF: Record<(typeof MEDICATION_KEYS)[number], string> = {
  statin: 'none', glp1: 'none', sglt2i: 'none', metformin: 'none',
  ezetimibe: 'not_yet', pcsk9i: 'not_yet', bempedoic_acid: 'not_yet',
  statin_escalation: 'not_yet', glp1_escalation: 'not_yet',
};

const ESCALATION_KEYS = new Set<string>(Object.values(ESCALATION_KEY_OF));
// Escalation answers get no history event, chart pin or medication review.
export function isEscalationKey(key: string): boolean {
  return ESCALATION_KEYS.has(key);
}

export const medicationSchema = z.object({
  medicationKey: z.enum(MEDICATION_KEYS),
  drugName: z.string().check(z.minLength(1, 'Drug name is required'), z.maxLength(100)),
  doseValue: z.optional(z.nullable(z.number().check(z.positive()))),
  doseUnit: z.optional(z.nullable(z.string().check(z.maxLength(20)))),
});

export const supplementSchema = z.object({
  supplementKey: z.string().check(z.minLength(1), z.maxLength(100), z.regex(/^[a-z0-9_]+$/, 'Supplement key must be lowercase alphanumeric with underscores')),
  supplementName: z.string().check(z.minLength(1), z.maxLength(200), z.regex(/^[a-zA-Z0-9\s\-+().,'\/]+$/, 'Supplement name contains invalid characters')),
  doseValue: z.optional(z.nullable(z.number().check(z.positive()))),
  doseUnit: z.optional(z.nullable(z.string().check(z.maxLength(20)))),
  status: z.optional(z.enum(['active', 'stopped'])),
  startedAt: z.optional(z.string()),
});

export const SCREENING_KEYS = [
  'colorectal_method', 'colorectal_last_date',
  'colorectal_result', 'colorectal_followup_status', 'colorectal_followup_date', 'colorectal_followup_interval_years',
  'breast_frequency', 'breast_last_date',
  'breast_result', 'breast_followup_status', 'breast_followup_date',
  'cervical_method', 'cervical_last_date',
  'cervical_result', 'cervical_followup_status', 'cervical_followup_date',
  'lung_smoking_history', 'lung_pack_years', 'lung_screening', 'lung_last_date',
  'lung_result', 'lung_followup_status', 'lung_followup_date',
  'prostate_discussion', 'prostate_psa_value', 'prostate_last_date',
  'endometrial_discussion', 'endometrial_abnormal_bleeding',
  'dexa_screening', 'dexa_last_date', 'dexa_result',
  'dexa_followup_status', 'dexa_followup_date',
] as const;

export const screeningSchema = z.object({
  screeningKey: z.enum(SCREENING_KEYS),
  value: z.string().check(z.minLength(1, 'Screening value is required'), z.maxLength(500)),
});
