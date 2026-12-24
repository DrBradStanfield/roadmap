import type { Suggestion } from './types';
import { getScreeningNextDueDate } from './types';
import { endometrialBleedingCard } from './screening-bleeding';
import { SCREENING_REFS, addDateCards, inAges, opensFollowup, ruleOf, ruleTakes, screeningAge, type CardText, type ScreeningRule } from './screening-rules';
import { monthLabel, onColonoscopySchedule } from './colonoscopy-schedule';
import { screeningFollowupCard } from './screening-followups';
import { psaNextDue, psaRaised, psaRuleHolds, raisedPsaCards } from './psa-schedule';
import type { SuggestionContext } from './suggestions-context';

export function buildScreeningSuggestions({ inputs, results, screenings, now }: SuggestionContext): Suggestion[] {
  const suggestions: Suggestion[] = [];

  if (screenings && results.age !== undefined) {
    const age = screeningAge(inputs, now, results.age);
    const sex = inputs.sex;
    const [COLORECTAL, BREAST, CERVICAL, LUNG, PROSTATE, ENDOMETRIAL, DEXA] =
      (['colorectal', 'breast', 'cervical', 'lung', 'prostate', 'endometrial', 'dexa'] as const).map(ruleOf);
    const fill = (t: CardText, due = '') => ({
      title: t.title,
      description: t.description.replace('{due}', () => due).replace('{packYears}', () => `${screenings.lungPackYears}`),
    });
    const notStarted = (r: ScreeningRule, choice: string | undefined) => !choice || choice === r.notStarted;

    function screeningStatus(lastDate: string | undefined, method: string | undefined): 'overdue' | 'upcoming' | 'unknown' {
      const nextDue = getScreeningNextDueDate(lastDate, method);
      if (!nextDue) return 'unknown';
      return now > nextDue ? 'overdue' : 'upcoming';
    }

    function nextDueStr(lastDate: string, method: string): string {
      const d = getScreeningNextDueDate(lastDate, method);
      return d ? monthLabel(d) : '';
    }

    function pushStart(r: ScreeningRule, priority: Suggestion['priority']): void {
      const start = 'ref' in r.cards.start ? SCREENING_REFS[r.cards.start.ref](age, sex) : r.cards.start;
      suggestions.push({ id: `screening-${r.id}`, category: 'screening', priority, ...fill(start) });
    }

    function pushScreeningStatus(r: ScreeningRule, status: 'overdue' | 'upcoming' | 'unknown', due: string, method?: string): void {
      const card = status === 'overdue' ? r.cards.overdue : status === 'upcoming' ? r.cards.upToDate : undefined;
      if (card) suggestions.push({ id: `screening-${r.id}-${status}`, category: 'screening', priority: status === 'overdue' ? 'attention' : 'info',
        ...fill(r === COLORECTAL ? SCREENING_REFS.colorectalStatus(card, age, method, screenings?.colorectalResult) : card, due) });
    }

    const pushDue = (r: ScreeningRule, lastDate: string, intervalKey: string) =>
      pushScreeningStatus(r, screeningStatus(lastDate, intervalKey), nextDueStr(lastDate, intervalKey), intervalKey);

    const screeningFollowup = (r: ScreeningRule, method: string, result: string | undefined, followupStatus: string | undefined, followupDate: string | undefined) =>
      screeningFollowupCard(r, method, result, followupStatus, followupDate, screenings, now);

    function pushStarted(r: ScreeningRule, method: string, lastDate: string | undefined, result: string | undefined,
      followupStatus: string | undefined, followupDate: string | undefined): void {
      const followup = lastDate && screeningFollowup(r, method, result, followupStatus, followupDate);
      if (followup) suggestions.push(followup);
      else if (lastDate) pushDue(r, lastDate, method);
      // On the colonoscopy schedule the next test is not the chosen one.
      else if (r !== COLORECTAL || !onColonoscopySchedule(screenings!)) suggestions.push(...addDateCards(r, method, result));
    }

    if (ruleTakes(COLORECTAL, COLORECTAL.cardAges, age, sex)) {
      if (notStarted(COLORECTAL, screenings.colorectalMethod)) pushStart(COLORECTAL, 'attention');
      else pushStarted(COLORECTAL, screenings.colorectalMethod!, screenings.colorectalLastDate,
        screenings.colorectalResult, screenings.colorectalFollowupStatus, screenings.colorectalFollowupDate);
    }

    if (ruleTakes(BREAST, BREAST.cardAges, age, sex)) {
      if (notStarted(BREAST, screenings.breastFrequency)) pushStart(BREAST, SCREENING_REFS.breastStart(age).priority);
      else pushStarted(BREAST, screenings.breastFrequency!, screenings.breastLastDate,
        screenings.breastResult, screenings.breastFollowupStatus, screenings.breastFollowupDate);
    }

    if (ruleTakes(CERVICAL, CERVICAL.cardAges, age, sex)) {
      if (notStarted(CERVICAL, screenings.cervicalMethod)) pushStart(CERVICAL, 'attention');
      else pushStarted(CERVICAL, screenings.cervicalMethod!, screenings.cervicalLastDate,
        screenings.cervicalResult, screenings.cervicalFollowupStatus, screenings.cervicalFollowupDate);
    }

    // ACS 2023 covers current and former smokers aged 50-80 with 20+ pack-years.
    // Dr Brad's rule: below 20 or past 80, keep abnormal CT follow-up until completed.
    const lungSmoker = inAges(LUNG.cardAges, age, sex, LUNG.followupIgnoresUpperAge) && SCREENING_REFS.lungSmoker(screenings);
    if (lungSmoker && (!inAges(LUNG.cardAges, age, sex) || !SCREENING_REFS.lungPackYears(screenings))) {
      const followup = screenings.lungScreening && !notStarted(LUNG, screenings.lungScreening) && screenings.lungLastDate
        && opensFollowup(LUNG, screenings.lungResult) && screenings.lungFollowupStatus !== 'completed'
        && screeningFollowup(LUNG, screenings.lungScreening, screenings.lungResult, screenings.lungFollowupStatus, screenings.lungFollowupDate);
      if (followup) suggestions.push(followup);
    } else if (lungSmoker) {
      if (notStarted(LUNG, screenings.lungScreening)) pushStart(LUNG, 'attention');
      else pushStarted(LUNG, screenings.lungScreening!, screenings.lungLastDate,
        screenings.lungResult, screenings.lungFollowupStatus, screenings.lungFollowupDate);
    }

    if (ruleTakes(PROSTATE, PROSTATE.cardAges, age, sex)) {
      const [raised, holds, due] = [psaRaised(screenings), psaRuleHolds(screenings), psaNextDue(screenings)];
      if (notStarted(PROSTATE, screenings.prostateDiscussion)) {
        if (!raised) pushStart(PROSTATE, 'info');
      } else if (screenings.prostateDiscussion === 'will_screen' && due) {
        const status = now > due ? 'overdue' : 'upcoming';
        // While the rule holds, even through a vague newer PSA, "up to date" reads as all clear.
        if (!(holds && status === 'upcoming')) pushScreeningStatus(PROSTATE, status, monthLabel(due));
      }
      if (holds) suggestions.push(...raisedPsaCards(screenings, now));
    }

    if (ruleTakes(ENDOMETRIAL, ENDOMETRIAL.cardAges, age, sex)) {
      if (screenings.endometrialAbnormalBleeding === 'yes_need_to_report') suggestions.push(endometrialBleedingCard());
      if (notStarted(ENDOMETRIAL, screenings.endometrialDiscussion)) pushStart(ENDOMETRIAL, 'info');
    }

    if (ruleTakes(DEXA, DEXA.cardAges, age, sex)) {
      if (notStarted(DEXA, screenings.dexaScreening)) {
        pushStart(DEXA, 'attention');
      } else if (opensFollowup(DEXA, screenings.dexaResult)) {
        const followup = screeningFollowup(DEXA, 'dexa_scan', screenings.dexaResult, screenings.dexaFollowupStatus, screenings.dexaFollowupDate);
        if (followup) {
          suggestions.push(followup);
        } else if (screenings.dexaLastDate) {
          pushDue(DEXA, screenings.dexaLastDate, 'dexa_scan');
        } else {
          suggestions.push(...addDateCards(DEXA, screenings.dexaScreening, screenings.dexaResult));
        }
      } else if (screenings.dexaResult === 'awaiting') {
        // Awaiting results: do not show a due card.
      } else if (screenings.dexaLastDate) {
        pushDue(DEXA, screenings.dexaLastDate, screenings.dexaResult === 'osteopenia' ? 'dexa_osteopenia' : 'dexa_normal');
      } else {
        suggestions.push(...addDateCards(DEXA, screenings.dexaScreening));
      }
    }
  }

  return suggestions;
}
