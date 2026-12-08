// The status words for Lp(a), HbA1c and the lipids. Moved verbatim out of
// calculations.ts, which re-exports them.
import { LPA_THRESHOLDS, HBA1C_THRESHOLDS } from './units';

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
