/**
 * Reminder categories, groups, cooldowns and shared thresholds. The schedule
 * itself (what is due, and when) is `reminder-schedule.ts`.
 */
import { isTakingDrug } from './history-change';
import { SHORT_MONTHS } from './record-time';
import { ISO_DATE } from './validation';
import { isEscalationKey } from './upsert-schemas';

// ===== Types =====

export type ReminderGroup = 'screening' | 'blood_test' | 'medication_review' | 'annual';

export type ReminderCategory =
  | 'screening_colorectal' | 'screening_breast' | 'screening_cervical'
  | 'screening_lung' | 'screening_prostate' | 'screening_dexa'
  | 'blood_test_lipids' | 'blood_test_hba1c' | 'blood_test_creatinine'
  | 'medication_review' | 'annual_checkin';

export const REMINDER_CATEGORIES: ReminderCategory[] = [
  'screening_colorectal', 'screening_breast', 'screening_cervical',
  'screening_lung', 'screening_prostate', 'screening_dexa',
  'blood_test_lipids', 'blood_test_hba1c', 'blood_test_creatinine',
  'medication_review', 'annual_checkin',
];

/** Group cooldowns in days. */
export const GROUP_COOLDOWNS: Record<ReminderGroup, number> = {
  screening: 90,
  blood_test: 180,
  medication_review: 365,
  annual: 365,
};

/** Blood test staleness threshold in months (read by the schedule). */
export const BLOOD_TEST_STALE_MONTHS = 12;

/** Medication review staleness threshold in months (read by the schedule). */
export const MEDICATION_REVIEW_STALE_MONTHS = 12;

/** Lipid metric types that count as "lipids" for blood_test_lipids reminders. */
export const LIPID_METRICS = ['ldl', 'total_cholesterol', 'hdl', 'triglycerides', 'apob'];

/** A decision against a medicine: "No", "Not tolerated", or bempedoic acid's
 *  'none', the one picker where 'none' is labelled "Not taking" (types.ts
 *  BEMPEDOIC_ACID_OPTIONS). The statin's 'none' also reads "Not taking" (US-06 AC30)
 *  but decides nothing, as 'none' ("Haven't tried yet") on every other picker. */
export function isDeclinedMedicine(m: { medicationKey: string; drugName: string }): boolean {
  return m.drugName === 'no' || m.drugName === 'not_tolerated' || (m.medicationKey === 'bempedoic_acid' && m.drugName === 'none');
}

/** A row the medication review counts: a real drug, or a decline (US-23 AC17,
 *  Brad 2026-11-23). "Haven't tried yet" decided nothing, and an escalation
 *  answer is not a medication (US-06 AC11). */
export function countsForMedicationReview(m: { medicationKey: string; drugName: string }): boolean {
  return !isEscalationKey(m.medicationKey) && (isTakingDrug(m.drugName) || isDeclinedMedicine(m));
}

// ===== Profile info needed for reminder eligibility =====

export interface ReminderProfile {
  /** Absent: only the sexed screenings drop out (US-07 AC8). */
  sex?: 'male' | 'female';
  age: number;
}

/** Latest measurement dates keyed by metric_type. */
export type MeasurementDates = Record<string, string>; // metric_type → ISO date string

/** Medication records with updated_at dates. */
export interface MedicationRecord {
  medicationKey: string;
  drugName: string;
  updatedAt: string; // ISO date string
}

/**
 * Get the category-to-group mapping.
 */
export function getCategoryGroup(category: ReminderCategory): ReminderGroup {
  if (category.startsWith('screening_')) return 'screening';
  if (category.startsWith('blood_test_')) return 'blood_test';
  if (category === 'annual_checkin') return 'annual';
  return 'medication_review';
}

/**
 * Format a date as "Mon YYYY" for email display.
 */
export function formatReminderDate(dateStr: string): string {
  const date = new Date(dateStr);
  // Date-only inputs name a calendar month, not an instant in the local zone.
  const dateOnly = ISO_DATE.test(dateStr);
  const month = dateOnly ? date.getUTCMonth() : date.getMonth();
  const year = dateOnly ? date.getUTCFullYear() : date.getFullYear();
  return `${SHORT_MONTHS[month]} ${year}`;
}
