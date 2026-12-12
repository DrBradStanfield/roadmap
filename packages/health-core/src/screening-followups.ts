// The screening follow-up cards: the card a result that opens a follow-up raises (screening-<id>-followup), read by
// the full plan (suggestions-screening.ts). The record plan shows none (US-77 AC16).
import { colonoscopyCard, monthLabel } from './colonoscopy-schedule';
import { getPostFollowupDueDate } from './followup-due';
import { opensFollowup, screeningFollowupInfo, type FollowupInfo, type ScreeningRule } from './screening-rules';
import type { ScreeningInputs, Suggestion } from './types';

/** Each screening's follow-up name and what its abnormal result means, from the table. */
const FOLLOWUP_INFO = screeningFollowupInfo();

/**
 * The follow-up card for a result that opens the row's follow-up (abnormal; DEXA's osteoporosis), by the follow-up's
 * status, or null to fall through to the routine overdue or up-to-date card.
 */
export function screeningFollowupCard(
  r: ScreeningRule,
  method: string,
  result: string | undefined,
  followupStatus: string | undefined,
  followupDate: string | undefined,
  screenings: ScreeningInputs,
  now: Date,
): Suggestion | null {
  if (!opensFollowup(r, result)) return null;
  const type = r.id;
  const name = type === 'dexa' ? 'DEXA' : type.charAt(0).toUpperCase() + type.slice(1); // an acronym (US-07 AC31)
  const info: FollowupInfo = FOLLOWUP_INFO[`${type}_${method}`] ?? { followupName: 'follow-up', abnormalMeans: 'abnormal result' };

  if (!followupStatus || followupStatus === 'not_organized') {
    return {
      id: `screening-${type}-followup`,
      category: 'screening',
      priority: 'urgent',
      title: `Organize ${info.followupName}`,
      description: `${info.opening ?? `Your screening showed a ${info.abnormalMeans}.`} Please organize a ${info.followupName} with your doctor.`,
    };
  }

  if (followupStatus === 'scheduled') {
    return {
      id: `screening-${type}-followup`,
      category: 'screening',
      priority: 'info',
      title: `${name} follow-up scheduled`,
      description: `Your ${info.followupName} is scheduled. Keep your appointment.`,
    };
  }

  if (type === 'colorectal') return colonoscopyCard(screenings, now); // completed: its own schedule, never the routine card (US-07 AC1j)
  const nextDue = getPostFollowupDueDate(type, method, result, followupStatus, followupDate);
  if (nextDue) {
    const nextDueLabel = monthLabel(nextDue);
    if (now > nextDue) {
      return {
        id: `screening-${type}-followup`,
        category: 'screening',
        priority: 'attention',
        title: `${name} screening overdue`,
        description: `Following your ${info.abnormalMeans}, your next screening was due ${nextDueLabel}. Please schedule your screening.`,
      };
    }
    return {
      id: `screening-${type}-followup`,
      category: 'screening',
      priority: 'info',
      title: `${name} screening up to date`,
      description: `Following your ${info.abnormalMeans}, next screening due ${nextDueLabel}.`,
    };
  }

  return null; // Fall through to default logic
}
