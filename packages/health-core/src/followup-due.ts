import { opensFollowup, postFollowupIntervals, ruleOf, type ScreeningId } from './screening-rules';
import type { ScreeningInputs, Suggestion } from './types';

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

const MONTH_ASKED: Partial<Record<ScreeningId, string>> = { breast: 'breast follow-up', cervical: 'colposcopy', lung: 'follow-up scan' };

// Dr Brad's rule: a follow-up marked "Completed" with no usable month never reads as up to date. Every plan shows this card instead of a due card.
export function followupMonthCard(type: ScreeningId, result: string | undefined, followupStatus: string | undefined, followupDate: string | undefined, method: string | undefined): Suggestion | null {
  const test = type === 'cervical' ? ruleOf('cervical').choice.options.find(o => o.value === method)?.followup?.name ?? MONTH_ASKED.cervical : MONTH_ASKED[type];
  return test === undefined || followupStatus !== 'completed' || followupDate || !opensFollowup(ruleOf(type), result) ? null : {
    id: `screening-${type}-followup`, category: 'screening', priority: 'attention', title: `Add your ${test} date`,
    description: `You've marked your ${test} as done. Add the month it was done to see when your next screening is due.`,
  };
}

// For the reminder: until the month is given, 12 months after the test.
export function completedFollowupDue(type: ScreeningId, method: string | undefined, result: string | undefined, followupStatus: string | undefined, followupDate: string | undefined, lastDate: string | undefined, s: ScreeningInputs): Date | null {
  return followupMonthCard(type, result, followupStatus, followupDate, method) ? getScreeningNextDueDate(lastDate, 12)
    : followupCardDue(type, method, result, followupStatus, followupDate, s);
}

// Screening intervals in months.
export const SCREENING_INTERVALS: Record<string, number> = {
  fit_annual: 12,
  colonoscopy_10yr: 120,
  annual: 12,
  biennial: 24,
  hpv_every_5yr: 60,
  hpv_self_every_3yr: 36,
  cotest_every_5yr: 60,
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

// Only mammograms keep the earlier routine date (Brad, 2027-01-01 and 2027-01-02).
// Lung-RADS v2022, note 2 counts from the CT being interpreted.
export function followupCardDue(
  type: ScreeningId, method: string | undefined, result: string | undefined, status: string | undefined,
  done: string | undefined, s: ScreeningInputs,
): Date | null {
  const after = getPostFollowupDueDate(type, method, result, status, done);
  if (!after) return null;
  if (type === 'dexa' && s.dexaLastDate && done && done.slice(0, 7) < s.dexaLastDate.slice(0, 7)) {
    return getScreeningNextDueDate(s.dexaLastDate, method) ?? after;
  }
  const last = type === 'breast' ? s.breastLastDate : undefined;
  const routine = getScreeningNextDueDate(last, method);
  return routine && routine < after ? routine : after;
}
