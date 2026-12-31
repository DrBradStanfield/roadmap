// The record plan shows none of these but the card that asks for a month (`followupMonthCard`).
import { colonoscopyCard, isNewAbnormal, monthLabel } from './colonoscopy-schedule';
import { followupMonthCard, getPostFollowupDueDate, getScreeningNextDueDate } from './followup-due';
import { AGREED_NOT_HAVING, opensFollowup, screeningFollowupInfo, type FollowupInfo, type ScreeningRule } from './screening-rules';
import type { ScreeningInputs, Suggestion } from './types';

const FOLLOWUP_INFO = screeningFollowupInfo();

// Dr Brad's words where the shared names do not fit the "decided with your doctor" card. Other cards keep the shared names.
const MAMMOGRAM_DECLINED = { title: 'Diagnostic imaging or biopsy', declined: 'diagnostic imaging or a biopsy after your abnormal mammogram' };
const DECLINED_WORDS: Record<string, { title?: string; declined: string }> = {
  colorectal_colonoscopy_10yr: { declined: 'a repeat colonoscopy after polyps were found on your colonoscopy' },
  breast_annual: MAMMOGRAM_DECLINED,
  breast_biennial: MAMMOGRAM_DECLINED,
  cervical_hpv_every_5yr: { declined: 'a colposcopy after your positive HPV result' },
  lung_annual_ldct: { declined: 'follow-up imaging after your abnormal LDCT result' },
};

const CERVICAL_RESULT: Record<string, string> = { hpv_every_5yr: 'HPV', pap_every_3yr: 'Pap' };

// Null means fall through to the routine overdue or up-to-date card.
export function screeningFollowupCard(
  r: ScreeningRule,
  method: string,
  result: string | undefined,
  followupStatus: string | undefined,
  followupDate: string | undefined,
  screenings: ScreeningInputs,
  now: Date,
  routineLastDate?: string,
): Suggestion | null {
  if (!opensFollowup(r, result)) return null;
  const type = r.id;
  const name = type === 'dexa' ? 'DEXA' : type.charAt(0).toUpperCase() + type.slice(1);
  const info: FollowupInfo = FOLLOWUP_INFO[`${type}_${method}`] ?? { followupName: 'follow-up', abnormalMeans: 'abnormal result' };

  if (!followupStatus || followupStatus === 'not_organized') {
    if (isNewAbnormal(r, screenings)) {
      return {
        id: `screening-${type}-followup`,
        category: 'screening',
        priority: 'attention',
        title: 'Discuss your new cervical result',
        description: `You recorded an abnormal ${CERVICAL_RESULT[method] ?? 'cervical screening'} result after your last follow-up. The next step can depend on this result and on your earlier ones, so it may differ from last time. Discuss with your doctor.`,
      };
    }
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
    const words = DECLINED_WORDS[`${type}_${method}`];
    return {
      id: `screening-${type}-followup`,
      category: 'screening',
      priority: 'info',
      title: `${words?.title ?? info.followupName.charAt(0).toUpperCase() + info.followupName.slice(1)}: decided with your doctor`,
      description: `You recorded that you and your doctor decided not to go ahead with ${words?.declined ?? `a ${info.followupName} after your ${info.abnormalMeans}`}. If your health or your wishes change, talk to your doctor again.`,
    };
  }

  // Completed colorectal follow-up uses its own schedule, never the routine card.
  if (type === 'colorectal') return colonoscopyCard(screenings, now);
  let nextDue = getPostFollowupDueDate(type, method, result, followupStatus, followupDate);
  if (nextDue) {
    const routine = getScreeningNextDueDate(routineLastDate, method);
    if (routine && routine < nextDue) nextDue = routine;
    if (type === 'dexa' && screenings.dexaLastDate && followupDate && followupDate.slice(0, 7) < screenings.dexaLastDate.slice(0, 7)) {
      nextDue = getScreeningNextDueDate(screenings.dexaLastDate, method) ?? nextDue;
    }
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

  return followupMonthCard(type, result, followupStatus, followupDate);
}
