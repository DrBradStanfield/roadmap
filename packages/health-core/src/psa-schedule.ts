import { bandDecides, formatGradedOrLimit } from './lab-limits';
import { PSA_THRESHOLDS } from './units';
import { getScreeningNextDueDate } from './followup-due';
import type { ScreeningInputs, Suggestion } from './types';

// Dr Brad's suggestion, after earlier ACS guidance, for men who will screen.
// Retest every 24 months below 2.5 ng/mL, otherwise every 12 unless the 3-month rule applies.
export const PSA_BIENNIAL_BELOW = 2.5;
// Dr Brad suggests repeating every 3 months at 4.0 ng/mL or above regardless of screening choice.
// Continue until a newer PSA shows it is below 4.0. A limit like "< 5" does not decide.
export const PSA_RAISED_MONTHS = 3;
const PSA_BIENNIAL_MONTHS = 24;

/** Local iPhone Reminders title for the 4.0-or-above reminder. Never emailed. */
export const PSA_REPEAT_NAME = 'Repeat PSA (your last result)';

// For a decisive limit, prostatePsaValue holds its representative value.
export const psaRaised = (s: ScreeningInputs): boolean =>
  s.prostatePsaValue !== undefined && s.prostatePsaValue >= PSA_THRESHOLDS.normal;

export const psaRuleHolds = (s: ScreeningInputs): boolean => psaRaised(s) || s.prostatePsaRaisedBefore === true;

function belowBiennialLine(s: ScreeningInputs): boolean {
  const limit = s.prostatePsaLimit;
  if (limit) return (limit.comparator === '<' || limit.comparator === '<=') && bandDecides([PSA_BIENNIAL_BELOW], limit.comparator, limit.bound);
  return s.prostatePsaValue !== undefined && s.prostatePsaValue < PSA_BIENNIAL_BELOW;
}

// For routine screening, a date without a value means 12 months unless the 3-month rule holds.
export function psaNextDue(s: ScreeningInputs): Date | null {
  if (psaRuleHolds(s)) return getScreeningNextDueDate(s.prostateLastDate, PSA_RAISED_MONTHS);
  if (s.prostateDiscussion !== 'will_screen') return null;
  return getScreeningNextDueDate(s.prostateLastDate, belowBiennialLine(s) ? PSA_BIENNIAL_MONTHS : 'will_screen');
}

const REPEAT_DECLINED = 'You chose not to have routine prostate screening, and that choice stands. ';
const REPEAT_LAST = 'Your last PSA was 4.0 or higher, so checking it again is about that result, not screening.';
const REPEAT_EARLIER = 'An earlier PSA was 4.0 or higher, and your latest result does not show it is below 4.0, so checking it again is about that result, not screening.';
const REPEAT_REST = ' Dr Brad suggests repeating it every 3 months while it stays at 4.0 or higher. Discuss with your doctor.';

export function raisedPsaCards(s: ScreeningInputs, now: Date): Suggestion[] {
  const cards: Suggestion[] = [];
  const due = psaNextDue(s);
  const raised = psaRaised(s);
  if (s.prostateDiscussion !== 'will_screen' && due && now > due) {
    cards.push({
      id: 'screening-prostate-repeat', category: 'screening', priority: 'attention', title: 'Repeat PSA test',
      description: `${s.prostateDiscussion === 'elected_not_to' ? REPEAT_DECLINED : ''}${raised ? REPEAT_LAST : REPEAT_EARLIER}${REPEAT_REST}`,
    });
  }
  // A vague latest PSA can keep the repeat due without justifying "Elevated PSA".
  if (!raised) return cards;
  const limit = s.prostatePsaLimit;
  const shown = `${formatGradedOrLimit('psa', limit ? limit.bound : s.prostatePsaValue!, 'si', limit?.comparator)} ng/mL`;
  cards.push({
    id: 'screening-prostate-elevated', category: 'screening', priority: 'attention', title: 'Elevated PSA',
    description: `Your PSA of ${shown} is 4.0 or higher, the level many doctors use to decide on further tests. A raised PSA can have several causes, including an enlarged prostate, infection or prostate cancer. Dr Brad suggests repeating the test every 3 months while it stays at 4.0 or higher. Discuss with your doctor.`,
  });
  return cards;
}
