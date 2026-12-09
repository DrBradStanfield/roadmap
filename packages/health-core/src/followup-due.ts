// The repeat due date after a follow-up, from the screening rules table. Moved verbatim out of types.ts, which
// re-exports it, so a reader of the follow-up date needs no other part of types.ts.
import { opensFollowup, postFollowupIntervals, ruleOf, type ScreeningId } from './screening-rules';

/**
 * Post-follow-up repeat intervals in months, keyed by "{screeningType}_{method}": after an abnormal
 * result + completed follow-up, use these instead of SCREENING_INTERVALS. A view of the rules table
 * (each method's or result's `postMonths`, screening-rules.ts); colorectal's 36 applies when the
 * colonoscopy report gave no follow-up time (US-07 AC1j).
 */
export const POST_FOLLOWUP_INTERVALS: Record<string, number> = postFollowupIntervals();

/**
 * The repeat due date after the result that opens the follow-up + its completion, or null
 * when the post-follow-up pattern doesn't apply. Single home for the interval
 * resolution — used by v1 reminders (overdue = now > due) and the v2 schedule
 * (emits the date itself). `intervalYears`, the colonoscopy report's follow-up
 * time, replaces the table's months (colorectal only, US-07 AC1j).
 */
export function getPostFollowupDueDate(
  type: ScreeningId,
  method: string | undefined,
  result: string | undefined,
  followupStatus: string | undefined,
  followupDate: string | undefined,
  intervalYears?: number,
): Date | null {
  if (!opensFollowup(ruleOf(type), result) || followupStatus !== 'completed' || !followupDate) return null;
  const methodKey = method ? `${type}_${method}` : `${type}_other`;
  const months = intervalYears ? intervalYears * 12 : POST_FOLLOWUP_INTERVALS[methodKey] ?? POST_FOLLOWUP_INTERVALS[`${type}_other`] ?? 12;
  const [year, month] = followupDate.split('-').map(Number);
  if (!year || !month) return null;
  return new Date(year, month - 1 + months);
}

/**
 * Screening interval in months, keyed by screening method value.
 */
export const SCREENING_INTERVALS: Record<string, number> = {
  fit_annual: 12,
  colonoscopy_10yr: 120,
  annual: 12,       // breast annual
  biennial: 24,     // breast biennial
  hpv_every_5yr: 60,
  pap_every_3yr: 36,
  annual_ldct: 12,
  will_screen: 12,  // prostate PSA default
  other: 12,        // fallback for "other" methods
  dexa_normal: 60,      // DEXA: 5 years for normal result
  dexa_osteopenia: 24,  // DEXA: 2 years for osteopenia
  dexa_scan: 24,        // DEXA: default 2 years if no result yet
};

/**
 * Calculate the next-due date for a screening based on last date and method interval (or months: PSA's, psa-schedule.ts).
 * Shared by suggestions-screening.ts (screeningStatus) and reminder-schedule.ts.
 * Returns null if inputs are invalid or missing.
 */
export function getScreeningNextDueDate(lastDate: string | undefined, method: string | number | undefined): Date | null {
  if (!lastDate || !method) return null;
  const intervalMonths = typeof method === 'number' ? method : SCREENING_INTERVALS[method] ?? 12;
  const [year, month] = lastDate.split('-').map(Number);
  if (!year || !month) return null;
  return new Date(year, month - 1 + intervalMonths);
}
