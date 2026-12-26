// Use the report's interval (1 to 10 whole years) from the colonoscopy date, or Dr Brad's 3-year default.
// The schedule is derived; never overwrite colorectalMethod.
import type { ScreeningInputs, Suggestion } from './types';
import { getPostFollowupDueDate } from './followup-due';
import { chainKeys, followupStarted, followupStatusKey, opensFollowup, readScreening, ruleOf, type ScreeningRule } from './screening-rules';
import { SHORT_MONTHS } from './record-time';

export const monthLabel = (d: Date): string => `${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}`;

const CARDS = {
  addDate: { title: 'Add your colonoscopy date', description: "You've marked your colonoscopy as done. Add the month it was done to see when your next colonoscopy is due." },
  dueDefault: { title: 'Colorectal screening up to date', description: "Following your colonoscopy, your next colonoscopy is due {due}. Dr Brad suggests repeating it every 3 years if your report didn't give a follow-up time." },
  dueAdvised: { title: 'Colorectal screening up to date', description: 'Following your colonoscopy, your next colonoscopy is due {due}, as your report advised.' },
  overdue: { title: 'Colonoscopy overdue', description: 'Following your colonoscopy, your next colonoscopy was due {due}. Please book it with your doctor.' },
} as const;

export function followupIntervalYears(value: string): number | undefined {
  const max = ruleOf('colorectal').followupInterval!.maxYears;
  const n = /^\d{1,2}$/.test(value.trim()) ? Number(value) : NaN;
  return n >= 1 && n <= max ? n : undefined;
}

const monthOf = (d: string): string => (/^\d{4}-\d{2}/.test(d) ? d.slice(0, 7) : '');

// Dr Brad's rule restarts follow-up only for a later abnormal screening month.
// Never restart in the same month or without a follow-up date.
const reopens = (r: ScreeningRule, s: ScreeningInputs, result: string): boolean => {
  const followed = monthOf(readScreening(s, `${r.id}_followup_date`));
  return !!r.newAbnormalRestarts && opensFollowup(r, result) && !!followed && monthOf(readScreening(s, r.dateKey!)) > followed;
};

// Cervical keeps the old follow-up date when the new abnormal result clears the status, so that date tells it from a first one.
export const isNewAbnormal = (r: ScreeningRule, s: ScreeningInputs): boolean =>
  r.newAbnormalRestarts === 'discuss' && reopens(r, s, readScreening(s, r.result!.key)) && !followupStarted(readScreening(s, followupStatusKey(r)));

// Only the form and the history blank the result. The plan and reminders use the stored answer.
export function shownScreeningResult(r: ScreeningRule, s: ScreeningInputs): string {
  const stored = readScreening(s, r.result!.key);
  return reopens(r, s, stored) && !isNewAbnormal(r, s) ? '' : stored;
}

// Form bound only. Uploads and merges can supply earlier dates. None for cervical: an earlier colposcopy can be entered after the test.
export const followupDateMin = (r: ScreeningRule, s: ScreeningInputs): string => (r.newAbnormalRestarts === true ? monthOf(readScreening(s, r.dateKey!)) : '');

// Always write stamped nulls so the cleared answers win a merge. A date write never clears.
// `r` is the rule whose result is being written. Over a normal result (a sync can leave the follow-up beside one) this abnormal result is a first one again.
export const reopenClears = (r: ScreeningRule | undefined, s: ScreeningInputs, value: string): string[] =>
  (r && reopens(r, s, value) ? (r.newAbnormalRestarts === 'discuss' && opensFollowup(r, readScreening(s, r.result!.key)) ? [followupStatusKey(r)] : chainKeys(r).slice(1)) : []);

export const onColonoscopySchedule = (s: ScreeningInputs): boolean =>
  opensFollowup(ruleOf('colorectal'), s.colorectalResult) && s.colorectalFollowupStatus === 'completed';

export const nextColonoscopyDue = (s: ScreeningInputs): Date | null => getPostFollowupDueDate('colorectal',
  s.colorectalMethod, s.colorectalResult, s.colorectalFollowupStatus, s.colorectalFollowupDate, s.colorectalFollowupIntervalYears);

// Only for someone on the colonoscopy schedule.
export function colonoscopyCard(s: ScreeningInputs, now: Date): Suggestion {
  const due = nextColonoscopyDue(s);
  const card = (c: { title: string; description: string }, priority: Suggestion['priority']): Suggestion => ({
    id: 'screening-colorectal-followup', category: 'screening', priority,
    title: c.title, description: due ? c.description.replace('{due}', monthLabel(due)) : c.description,
  });
  if (!due) return card(CARDS.addDate, 'attention');
  if (now > due) return card(CARDS.overdue, 'attention');
  return card(s.colorectalFollowupIntervalYears ? CARDS.dueAdvised : CARDS.dueDefault, 'info');
}
