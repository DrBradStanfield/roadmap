import { opensFollowup, postFollowupIntervals, ruleOf, type ScreeningId } from './screening-rules';

// Months after completed follow-up, keyed by "{screeningType}_{method}".
// Colorectal defaults to 36 months when the report gives no follow-up time.
export const POST_FOLLOWUP_INTERVALS: Record<string, number> = postFollowupIntervals();

// Pass intervalYears only for colorectal screening. The colonoscopy report overrides the table.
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

// Screening intervals in months.
export const SCREENING_INTERVALS: Record<string, number> = {
  fit_annual: 12,
  colonoscopy_10yr: 120,
  annual: 12, // Breast
  biennial: 24, // Breast
  hpv_every_5yr: 60,
  pap_every_3yr: 36,
  annual_ldct: 12,
  will_screen: 12, // Prostate PSA default
  other: 12,
  dexa_normal: 60,
  dexa_osteopenia: 24,
  dexa_scan: 24, // Default if no result yet
};

// A numeric method is an interval in months.
export function getScreeningNextDueDate(lastDate: string | undefined, method: string | number | undefined): Date | null {
  if (!lastDate || !method) return null;
  const intervalMonths = typeof method === 'number' ? method : SCREENING_INTERVALS[method] ?? 12;
  const [year, month] = lastDate.split('-').map(Number);
  if (!year || !month) return null;
  return new Date(year, month - 1 + intervalMonths);
}
