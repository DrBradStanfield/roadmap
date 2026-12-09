// The screening follow-up cards (Brad 2026-12-10, "restore all, including the PSA"): the card a result that opens a
// follow-up raises (screening-<id>-followup), built in one light file, read by the full plan
// (suggestions-screening.ts) and by the record plan (record-screening.ts, US-77), so the two cannot part. The record
// shows them under the full plan's own gates, with the full plan's raised-PSA cards (psa-schedule.ts): kept
// exceptions, the only screening cards a result raises there.
import { colonoscopyCard, monthLabel } from './colonoscopy-schedule';
import { getPostFollowupDueDate } from './followup-due';
import { psaRaised, psaRuleHolds, raisedPsaCards } from './psa-schedule';
import { SCREENING_REFS, inAges, opensFollowup, ruleOf, ruleTakes, screeningFollowupInfo, type FollowupInfo, type ScreeningId, type ScreeningRule } from './screening-rules';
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

const camel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()) as keyof ScreeningInputs;
const answer = (s: ScreeningInputs, key: string): string | undefined => {
  const v = s[camel(key)];
  return v === undefined || v === null || v === '' ? undefined : String(v);
};

/**
 * The cards a result raises for one screening, under the full plan's own gates (suggestions-screening.ts): its
 * follow-up card, and for prostate the raised-PSA cards. `age` is the screening age. In the full plan's order.
 */
export function resultCards(id: ScreeningId, age: number, sex: string | undefined, s: ScreeningInputs, now: Date): Suggestion[] {
  const r = ruleOf(id);
  if (id === 'prostate') return ruleTakes(r, r.cardAges, age, sex) && psaRuleHolds(s) ? raisedPsaCards(s, now) : [];
  if (id === 'endometrial') return [];
  const method = answer(s, r.choice.key);
  const started = method !== undefined && method !== r.notStarted;
  const result = r.result ? answer(s, r.result.key) : undefined;
  const status = answer(s, `${id}_followup_status`), date = answer(s, `${id}_followup_date`);
  const last = r.dateKey ? answer(s, r.dateKey) : undefined;
  const card = (m: string) => screeningFollowupCard(r, m, result, status, date, s, now);
  if (id === 'dexa') {
    const followup = ruleTakes(r, r.cardAges, age, sex) && started && opensFollowup(r, result) ? card('dexa_scan') : null;
    return followup ? [followup] : [];
  }
  if (id === 'lung') {
    // Below 20 pack-years or past 80, an abnormal CT keeps its follow-up card until the follow-up is completed (US-07 AC1f, AC1g).
    const smoker = inAges(r.cardAges, age, sex, r.followupIgnoresUpperAge) && SCREENING_REFS.lungSmoker(s);
    if (!smoker || !started || !last) return [];
    const outside = !inAges(r.cardAges, age, sex) || !SCREENING_REFS.lungPackYears(s);
    const followup = outside && (!opensFollowup(r, result) || status === 'completed') ? null : card(method);
    return followup ? [followup] : [];
  }
  const followup = ruleTakes(r, r.cardAges, age, sex) && started && last ? card(method) : null;
  return followup ? [followup] : [];
}

/** While the PSA is raised, "Elevated PSA" shows without the prostate start card (the full plan's Change 3, D19). */
export const psaWithholdsStart = (s: ScreeningInputs): boolean => psaRaised(s);
