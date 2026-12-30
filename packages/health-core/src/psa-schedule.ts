import { formatGradedOrLimit } from './lab-limits';
import { getScreeningNextDueDate } from './followup-due';
import type { ScreeningInputs, Suggestion } from './types';

export { psaBand, PSA_BIENNIAL_BELOW } from './psa-band';

export const PSA_RAISED_MONTHS = 3;
const PSA_BIENNIAL_MONTHS = 24;
export const PSA_REPEAT_NAME = 'Repeat PSA (your last result)';

export const psaRaised = (s: ScreeningInputs) => s.prostatePsaBand?.kind === 'raised';

export function psaRuleHolds({ prostatePsaBand: band }: ScreeningInputs): boolean {
  return band?.kind === 'raised' || (band?.kind === 'undecided' && band.raisedBefore);
}

export function psaNextDue(s: ScreeningInputs): Date | null {
  if (psaRuleHolds(s)) return getScreeningNextDueDate(s.prostateLastDate, PSA_RAISED_MONTHS);
  if (s.prostateDiscussion !== 'will_screen') return null;
  return getScreeningNextDueDate(s.prostateLastDate, s.prostatePsaBand?.kind === 'below-interval' ? PSA_BIENNIAL_MONTHS : 'will_screen');
}

const REPEAT_DECLINED = 'You chose not to have routine prostate screening, and that choice stands. ';
const REPEAT_EARLIER = 'An earlier PSA was raised, and your latest result does not show it has come down, so checking it again is about that result, not screening.';

export function raisedPsaCards(s: ScreeningInputs, now: Date): Suggestion[] {
  const cards: Suggestion[] = [];
  if (!s.prostatePsaBand) return cards;
  const line = s.prostatePsaBand.line.toFixed(1);
  const last = `Your last PSA was ${line} or higher, so checking it again is about that result, not screening.`;
  const rest = ` Dr Brad suggests repeating it every 3 months while it stays at ${line} or higher. Discuss with your doctor.`;
  const due = psaNextDue(s);
  const raised = psaRaised(s);
  if (s.prostateDiscussion !== 'will_screen' && due && now > due) {
    cards.push({
      id: 'screening-prostate-repeat', category: 'screening', priority: 'attention', title: 'Repeat PSA test',
      description: `${s.prostateDiscussion === 'elected_not_to' ? REPEAT_DECLINED : ''}${raised ? last : REPEAT_EARLIER}${rest}`,
    });
  }
  // A vague latest PSA can keep the repeat due without justifying "Elevated PSA".
  if (!raised) return cards;
  const limit = s.prostatePsaLimit;
  const shown = `${formatGradedOrLimit('psa', limit ? limit.bound : s.prostatePsaValue!, 'si', limit?.comparator)} ng/mL`;
  cards.push({
    id: 'screening-prostate-elevated', category: 'screening', priority: 'attention', title: 'Elevated PSA',
    description: `Your PSA of ${shown} is ${line} or higher. The American Cancer Society recommends further tests from 3.0 ng/mL under 70, and from 6.5 ng/mL at 70 and over. A raised PSA can have several causes, including an enlarged prostate, infection or prostate cancer. Dr Brad suggests repeating the test every 3 months while it stays at ${line} or higher. Discuss with your doctor.`,
  });
  return cards;
}
