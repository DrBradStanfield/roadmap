import { isTakingDrug } from './history-change';
import { SHORT_MONTHS } from './record-time';
import { ISO_DATE } from './validation';
import { isEscalationKey } from './upsert-schemas';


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

export const BLOOD_TEST_STALE_MONTHS = 12;

export const MEDICATION_REVIEW_STALE_MONTHS = 12;

export const LIPID_METRICS = ['ldl', 'total_cholesterol', 'hdl', 'triglycerides', 'apob'];

// Only bempedoic acid labels 'none' as "Not taking". Elsewhere it means "Haven't tried yet".
export function isDeclinedMedicine(m: { medicationKey: string; drugName: string }): boolean {
  return m.drugName === 'no' || m.drugName === 'not_tolerated' || (m.medicationKey === 'bempedoic_acid' && m.drugName === 'none');
}

// Dr Brad's medication review counts a real drug or a decline. Escalation answers do not count.
export function countsForMedicationReview(m: { medicationKey: string; drugName: string }): boolean {
  return !isEscalationKey(m.medicationKey) && (isTakingDrug(m.drugName) || isDeclinedMedicine(m));
}


export interface ReminderProfile {
  // If absent, only the sex-specific screenings drop out.
  sex?: 'male' | 'female';
  age: number;
}

export type MeasurementDates = Record<string, string>; // metric_type → ISO date string

export interface MedicationRecord {
  medicationKey: string;
  drugName: string;
  updatedAt: string; // ISO date string
}

export function getCategoryGroup(category: ReminderCategory): ReminderGroup {
  if (category.startsWith('screening_')) return 'screening';
  if (category.startsWith('blood_test_')) return 'blood_test';
  if (category === 'annual_checkin') return 'annual';
  return 'medication_review';
}

export function formatReminderDate(dateStr: string): string {
  const date = new Date(dateStr);
  // Date-only inputs name a calendar month, not an instant in the local zone.
  const dateOnly = ISO_DATE.test(dateStr);
  const month = dateOnly ? date.getUTCMonth() : date.getMonth();
  const year = dateOnly ? date.getUTCFullYear() : date.getFullYear();
  return `${SHORT_MONTHS[month]} ${year}`;
}
