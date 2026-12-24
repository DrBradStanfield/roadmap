// The record plan never shows follow-up cards.
import { colonoscopyCard, monthLabel } from './colonoscopy-schedule';
import { getPostFollowupDueDate } from './followup-due';
import { AGREED_NOT_HAVING, opensFollowup, screeningFollowupInfo, type FollowupInfo, type ScreeningRule } from './screening-rules';
import type { ScreeningInputs, Suggestion } from './types';

const FOLLOWUP_INFO = screeningFollowupInfo();

// Null means fall through to the routine overdue or up-to-date card.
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
  const name = type === 'dexa' ? 'DEXA' : type.charAt(0).toUpperCase() + type.slice(1);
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

  if (followupStatus === AGREED_NOT_HAVING) {
    return {
      id: `screening-${type}-followup`,
      category: 'screening',
      priority: 'info',
      title: `${info.followupName.charAt(0).toUpperCase()}${info.followupName.slice(1)}: decided with your doctor`,
      description: `You recorded that you and your doctor decided not to go ahead with a ${info.followupName} after your ${info.abnormalMeans}. If your health or your wishes change, talk to your doctor again.`,
    };
  }

  // Completed colorectal follow-up uses its own schedule, never the routine card.
  if (type === 'colorectal') return colonoscopyCard(screenings, now);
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

  return null;
}
