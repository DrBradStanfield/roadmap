import { EGFR_THRESHOLDS, LPA_THRESHOLDS, HBA1C_THRESHOLDS, isWaistToHeightElevated } from './units';
import { BMI_THRESHOLDS } from './bmi-thresholds';

/** `lpa` in nmol/L. */
export function getLpaStatus(lpa: number): string {
  if (lpa >= LPA_THRESHOLDS.elevated) return 'Elevated';
  if (lpa >= LPA_THRESHOLDS.normal) return 'Borderline';
  return 'Normal';
}

/** `hba1c` in mmol/mol (IFCC). */
export function getHba1cStatus(hba1c: number): string {
  if (hba1c >= HBA1C_THRESHOLDS.diabetes) return 'Diabetic';
  if (hba1c >= HBA1C_THRESHOLDS.prediabetes) return 'Prediabetic';
  return 'Normal';
}

/** For LDL and non-HDL, `optimal` is the plan's treatment target. */
export function getLipidStatus(value: number, thresholds: { optimal?: number; borderline: number; high: number; veryHigh?: number }): string {
  if (thresholds.veryHigh !== undefined && value >= thresholds.veryHigh) return 'Very High';
  if (value >= thresholds.high) return 'High';
  if (value >= thresholds.borderline) return 'Borderline';
  if (thresholds.optimal !== undefined && value >= thresholds.optimal) return 'Above optimal';
  return 'Optimal';
}

// KDIGO 2024 names apply below 60. Normal (≥70) and Low Normal (60-69) are the tool's own.
export function getEgfrStatus(egfr: number): string {
  if (egfr >= EGFR_THRESHOLDS.normal) return 'Normal';
  if (egfr >= EGFR_THRESHOLDS.lowNormal) return 'Low Normal';
  if (egfr >= EGFR_THRESHOLDS.mildlyDecreased) return 'Mildly to Moderately Decreased';
  if (egfr >= EGFR_THRESHOLDS.moderatelyDecreased) return 'Moderately to Severely Decreased';
  if (egfr >= EGFR_THRESHOLDS.severelyDecreased) return 'Severely Decreased';
  return 'Kidney Failure';
}

// AACE 2025 / NICE guidelines inform the waist-to-height check.
// The tool reclassifies BMI 25 to under 30 as Normal when WHtR is below 0.5.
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
