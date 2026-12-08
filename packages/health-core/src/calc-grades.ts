// The status words for Lp(a), HbA1c, the lipids, eGFR and the BMI category. Moved verbatim out of
// calculations.ts (eGFR's by way of kidney.ts, BMI's by way of calc-basic.ts), which re-exports them.
import { EGFR_THRESHOLDS, LPA_THRESHOLDS, HBA1C_THRESHOLDS, isWaistToHeightElevated } from './units';
import { BMI_THRESHOLDS } from './bmi-thresholds';

/**
 * Get Lp(a) status label.
 * Normal (<75 nmol/L), Borderline (75-124), Elevated (≥125).
 */
export function getLpaStatus(lpa: number): string {
  if (lpa >= LPA_THRESHOLDS.elevated) return 'Elevated';
  if (lpa >= LPA_THRESHOLDS.normal) return 'Borderline';
  return 'Normal';
}

/**
 * Get HbA1c status label. Inputs in mmol/mol (IFCC, canonical).
 * Normal (<5.7% / <38.8 mmol/mol), Prediabetic (5.7-6.4%), Diabetic (≥6.5%).
 */
export function getHba1cStatus(hba1c: number): string {
  if (hba1c >= HBA1C_THRESHOLDS.diabetes) return 'Diabetic';
  if (hba1c >= HBA1C_THRESHOLDS.prediabetes) return 'Prediabetic';
  return 'Normal';
}

/**
 * Get lipid status label from a value and its thresholds.
 * Works for ApoB (2-tier), Non-HDL, LDL, triglycerides (3-tier with veryHigh).
 * With an `optimal` line, values from it up to Borderline are "Above optimal"
 * (LDL and non-HDL carry the plan's treatment targets, US-07 AC5).
 */
export function getLipidStatus(value: number, thresholds: { optimal?: number; borderline: number; high: number; veryHigh?: number }): string {
  if (thresholds.veryHigh !== undefined && value >= thresholds.veryHigh) return 'Very High';
  if (value >= thresholds.high) return 'High';
  if (value >= thresholds.borderline) return 'Borderline';
  if (thresholds.optimal !== undefined && value >= thresholds.optimal) return 'Above optimal';
  return 'Optimal';
}

/**
 * Get eGFR status label.
 * KDIGO 2024 names from 60 down; Normal (≥70) and Low Normal (60-69) are the tool's own
 * (algorithm §3): Mildly to Moderately Decreased (45-59, G3a), Moderately to Severely
 * Decreased (30-44, G3b), Severely Decreased (15-29), Kidney Failure (<15).
 */
export function getEgfrStatus(egfr: number): string {
  if (egfr >= EGFR_THRESHOLDS.normal) return 'Normal';
  if (egfr >= EGFR_THRESHOLDS.lowNormal) return 'Low Normal';
  if (egfr >= EGFR_THRESHOLDS.mildlyDecreased) return 'Mildly to Moderately Decreased';
  if (egfr >= EGFR_THRESHOLDS.moderatelyDecreased) return 'Moderately to Severely Decreased';
  if (egfr >= EGFR_THRESHOLDS.severelyDecreased) return 'Severely Decreased';
  return 'Kidney Failure';
}

/**
 * Get BMI category, optionally adjusted by waist-to-height ratio.
 * Per AACE 2025 / NICE guidelines, BMI 25-29.9 with healthy WHtR (< 0.5)
 * is reclassified as "Normal" since central adiposity is absent.
 */
export function getBMICategory(bmi: number, waistToHeightRatio?: number): string {
  if (bmi < BMI_THRESHOLDS.normal) return 'Underweight';
  if (bmi < BMI_THRESHOLDS.overweight) return 'Normal';
  if (bmi < BMI_THRESHOLDS.obese) {
    if (waistToHeightRatio !== undefined && !isWaistToHeightElevated(waistToHeightRatio)) return 'Normal';
    return 'Overweight';
  }
  if (bmi < BMI_THRESHOLDS.obeseClass2) return 'Obese (Class I)';
  if (bmi < BMI_THRESHOLDS.obeseClass3) return 'Obese (Class II)';
  return 'Obese (Class III)';
}
