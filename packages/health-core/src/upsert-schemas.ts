import * as z from './zod';

/**
 * Valid medication keys for the medications table.
 */
export const MEDICATION_KEYS = [
  'statin', 'ezetimibe', 'statin_escalation', 'pcsk9i', 'bempedoic_acid',
  'glp1', 'glp1_escalation', 'sglt2i', 'metformin',
] as const;

/** Each drug's escalation key: the answer to the plan's "tried a higher dose or a switch?" question, not a medication (US-06 AC11). */
export const ESCALATION_KEY_OF = { statin: 'statin_escalation', glp1: 'glp1_escalation' } as const;

/** The value each medication key reads as unanswered: a drug's "haven't tried
 *  yet" ('none') or a step's "not yet". A row is never removed, so this is what
 *  the chat's Undo writes for a key that had no row (US-06 AC12). */
export const UNANSWERED_OF: Record<(typeof MEDICATION_KEYS)[number], string> = {
  statin: 'none', glp1: 'none', sglt2i: 'none', metformin: 'none',
  ezetimibe: 'not_yet', pcsk9i: 'not_yet', bempedoic_acid: 'not_yet',
  statin_escalation: 'not_yet', glp1_escalation: 'not_yet',
};

const ESCALATION_KEYS = new Set<string>(Object.values(ESCALATION_KEY_OF));
/** An escalation key holds an answer, not a medication: no history event, no
 *  chart pin, no medication review (US-06 AC11). */
export function isEscalationKey(key: string): boolean {
  return ESCALATION_KEYS.has(key);
}

/**
 * Schema for validating a medication upsert request (FHIR-compatible).
 */
export const medicationSchema = z.object({
  medicationKey: z.enum(MEDICATION_KEYS),
  drugName: z.string().check(z.minLength(1, 'Drug name is required'), z.maxLength(100)),
  doseValue: z.optional(z.nullable(z.number().check(z.positive()))),
  doseUnit: z.optional(z.nullable(z.string().check(z.maxLength(20)))),
});

/**
 * Schema for validating a supplement upsert request.
 */
export const supplementSchema = z.object({
  supplementKey: z.string().check(z.minLength(1), z.maxLength(100), z.regex(/^[a-z0-9_]+$/, 'Supplement key must be lowercase alphanumeric with underscores')),
  supplementName: z.string().check(z.minLength(1), z.maxLength(200), z.regex(/^[a-zA-Z0-9\s\-+().,'\/]+$/, 'Supplement name contains invalid characters')),
  doseValue: z.optional(z.nullable(z.number().check(z.positive()))),
  doseUnit: z.optional(z.nullable(z.string().check(z.maxLength(20)))),
  status: z.optional(z.enum(['active', 'stopped'])),
  startedAt: z.optional(z.string()),
});

/**
 * Valid screening keys for the screenings table.
 */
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

/**
 * Schema for validating a screening upsert request.
 */
export const screeningSchema = z.object({
  screeningKey: z.enum(SCREENING_KEYS),
  value: z.string().check(z.minLength(1, 'Screening value is required'), z.maxLength(500)),
});
