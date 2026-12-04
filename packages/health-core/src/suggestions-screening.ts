// The plan's cancer screening and bone density (DEXA) cards (untangle lead A2-2), moved verbatim from
// generateSuggestions (suggestions.ts), which places them after the lipid medicine cascade.
import type { Suggestion } from './types';
import { getPostFollowupDueDate, getScreeningNextDueDate } from './types';
import { SCREENING_REFS, inAges, opensFollowup, ruleOf, ruleTakes, screeningAge, screeningFollowupInfo, type CardText, type FollowupInfo, type ScreeningRule } from './screening-rules';
import { colonoscopyCard, monthLabel } from './colonoscopy-schedule';
import { psaNextDue, psaRaised, psaRuleHolds, raisedPsaCards } from './psa-schedule';
import type { SuggestionContext } from './suggestions-context';

/** Each screening's follow-up name and what its abnormal result means, from the table. */
const FOLLOWUP_INFO = screeningFollowupInfo();

/** The screening and DEXA cards, in the plan's order: none without screening answers or a known age. */
export function buildScreeningSuggestions({ inputs, results, screenings, now }: SuggestionContext): Suggestion[] {
  const suggestions: Suggestion[] = [];

  // === Cancer screening suggestions ===
  // Ages, "not started" answers, follow-up triggers and card text are the table's (screening-rules.ts).
  if (screenings && results.age !== undefined) {
    const age = screeningAge(inputs, now, results.age); // the reminders' age (US-23 AC6c)
    const sex = inputs.sex;
    const [COLORECTAL, BREAST, CERVICAL, LUNG, PROSTATE, ENDOMETRIAL, DEXA] =
      (['colorectal', 'breast', 'cervical', 'lung', 'prostate', 'endometrial', 'dexa'] as const).map(ruleOf);
    /** A row's card text, with `{due}` and lung's `{packYears}` filled in. */
    const fill = (t: CardText, due = '') => ({
      title: t.title,
      description: t.description.replace('{due}', () => due).replace('{packYears}', () => `${screenings.lungPackYears}`),
    });
    const notStarted = (r: ScreeningRule, choice: string | undefined) => !choice || choice === r.notStarted;

    /** Check if a screening is overdue given its last date and method's interval. */
    function screeningStatus(lastDate: string | undefined, method: string | undefined): 'overdue' | 'upcoming' | 'unknown' {
      const nextDue = getScreeningNextDueDate(lastDate, method);
      if (!nextDue) return 'unknown';
      return now > nextDue ? 'overdue' : 'upcoming';
    }

    function nextDueStr(lastDate: string, method: string): string {
      const d = getScreeningNextDueDate(lastDate, method);
      return d ? monthLabel(d) : '';
    }

    /** Push a row's start card. */
    function pushStart(r: ScreeningRule, priority: Suggestion['priority']): void {
      const start = 'ref' in r.cards.start ? SCREENING_REFS[r.cards.start.ref](age, sex) : r.cards.start;
      suggestions.push({ id: `screening-${r.id}`, category: 'screening', priority, ...fill(start) });
    }

    /** Push a row's overdue or up-to-date card; colorectal's reads the method for its FIT line from 55. */
    function pushScreeningStatus(r: ScreeningRule, status: 'overdue' | 'upcoming' | 'unknown', due: string, method?: string): void {
      const card = status === 'overdue' ? r.cards.overdue : status === 'upcoming' ? r.cards.upToDate : undefined;
      if (card) suggestions.push({ id: `screening-${r.id}-${status}`, category: 'screening', priority: status === 'overdue' ? 'attention' : 'info',
        ...fill(r === COLORECTAL ? SCREENING_REFS.colorectalStatus(card, age, method, screenings?.colorectalResult) : card, due) });
    }

    const pushDue = (r: ScreeningRule, lastDate: string, intervalKey: string) =>
      pushScreeningStatus(r, screeningStatus(lastDate, intervalKey), nextDueStr(lastDate, intervalKey), intervalKey);

    /**
     * Check if a screening has the result that opens its follow-up (abnormal; DEXA's osteoporosis).
     * Returns a suggestion if follow-up logic applies, or null to fall through to normal overdue/upcoming logic.
     */
    function screeningFollowup(
      r: ScreeningRule,
      method: string,
      result: string | undefined,
      followupStatus: string | undefined,
      followupDate: string | undefined,
    ): Suggestion | null {
      if (!opensFollowup(r, result)) return null;
      const type = r.id;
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
          title: `${type.charAt(0).toUpperCase() + type.slice(1)} follow-up scheduled`,
          description: `Your ${info.followupName} is scheduled. Keep your appointment.`,
        };
      }

      if (r === COLORECTAL) return colonoscopyCard(screenings!, now); // completed: its own schedule, never the routine card (US-07 AC1j)
      const nextDue = getPostFollowupDueDate(type, method, result, followupStatus, followupDate);
      if (nextDue) {
        const nextDueLabel = monthLabel(nextDue);
        if (now > nextDue) {
          return {
            id: `screening-${type}-followup`,
            category: 'screening',
            priority: 'attention',
            title: `${type.charAt(0).toUpperCase() + type.slice(1)} screening overdue`,
            description: `Following your ${info.abnormalMeans}, your next screening was due ${nextDueLabel}. Please schedule your screening.`,
          };
        }
        return {
          id: `screening-${type}-followup`,
          category: 'screening',
          priority: 'info',
          title: `${type.charAt(0).toUpperCase() + type.slice(1)} screening up to date`,
          description: `Following your ${info.abnormalMeans}, next screening due ${nextDueLabel}.`,
        };
      }

      return null; // Fall through to default logic
    }

    /** A started screening with a date: its follow-up card, else overdue or up to date. */
    function pushStarted(r: ScreeningRule, method: string, lastDate: string, result: string | undefined,
      followupStatus: string | undefined, followupDate: string | undefined): void {
      const followup = screeningFollowup(r, method, result, followupStatus, followupDate);
      if (followup) suggestions.push(followup);
      else pushDue(r, lastDate, method);
    }

    if (ruleTakes(COLORECTAL, COLORECTAL.cardAges, age, sex)) {
      if (notStarted(COLORECTAL, screenings.colorectalMethod)) pushStart(COLORECTAL, 'attention');
      else if (screenings.colorectalLastDate) pushStarted(COLORECTAL, screenings.colorectalMethod!, screenings.colorectalLastDate,
        screenings.colorectalResult, screenings.colorectalFollowupStatus, screenings.colorectalFollowupDate);
    }

    if (ruleTakes(BREAST, BREAST.cardAges, age, sex)) {
      if (notStarted(BREAST, screenings.breastFrequency)) pushStart(BREAST, SCREENING_REFS.breastStart(age).priority);
      else if (screenings.breastLastDate) pushStarted(BREAST, screenings.breastFrequency!, screenings.breastLastDate,
        screenings.breastResult, screenings.breastFollowupStatus, screenings.breastFollowupDate);
    }

    if (ruleTakes(CERVICAL, CERVICAL.cardAges, age, sex)) {
      if (notStarted(CERVICAL, screenings.cervicalMethod)) pushStart(CERVICAL, 'attention');
      else if (screenings.cervicalLastDate) pushStarted(CERVICAL, screenings.cervicalMethod!, screenings.cervicalLastDate,
        screenings.cervicalResult, screenings.cervicalFollowupStatus, screenings.cervicalFollowupDate);
    }

    // Lung (age 50-80, smokers with 20+ pack-years — ACS 2023). Below 20 or past 80, an abnormal CT
    // keeps its follow-up card until the follow-up is completed (US-07 AC1f, AC1g; Brad 2026-11-03).
    const lungSmoker = inAges(LUNG.cardAges, age, sex, LUNG.followupIgnoresUpperAge) && SCREENING_REFS.lungSmoker(screenings);
    if (lungSmoker && (!inAges(LUNG.cardAges, age, sex) || !SCREENING_REFS.lungPackYears(screenings))) {
      const followup = screenings.lungScreening && !notStarted(LUNG, screenings.lungScreening) && screenings.lungLastDate
        && opensFollowup(LUNG, screenings.lungResult) && screenings.lungFollowupStatus !== 'completed'
        && screeningFollowup(LUNG, screenings.lungScreening, screenings.lungResult, screenings.lungFollowupStatus, screenings.lungFollowupDate);
      if (followup) suggestions.push(followup);
    } else if (lungSmoker) {
      if (notStarted(LUNG, screenings.lungScreening)) pushStart(LUNG, 'attention');
      else if (screenings.lungLastDate) pushStarted(LUNG, screenings.lungScreening!, screenings.lungLastDate,
        screenings.lungResult, screenings.lungFollowupStatus, screenings.lungFollowupDate);
    }

    // Prostate — shared decision. While the PSA is raised (4.0 or above), "Elevated PSA" shows alone (Change 3, D19).
    // The next PSA by level, and "Repeat PSA test" for a man who does not screen (Change 4, US-06 AC21): psa-schedule.ts.
    if (ruleTakes(PROSTATE, PROSTATE.cardAges, age, sex)) {
      const [raised, holds, due] = [psaRaised(screenings), psaRuleHolds(screenings), psaNextDue(screenings)];
      if (notStarted(PROSTATE, screenings.prostateDiscussion)) {
        if (!raised) pushStart(PROSTATE, 'info');
      } else if (screenings.prostateDiscussion === 'will_screen' && due) {
        const status = now > due ? 'overdue' : 'upcoming';
        // US-06 AC17 (Brad 2026-11-03): beside "Elevated PSA", or while the rule holds through a vague newer PSA (AC21 item 6, F3), "up to date" reads as all clear. Overdue still shows.
        if (!(holds && status === 'upcoming')) pushScreeningStatus(PROSTATE, status, monthLabel(due));
      }
      if (holds) suggestions.push(...raisedPsaCards(screenings, now));
    }

    if (ruleTakes(ENDOMETRIAL, ENDOMETRIAL.cardAges, age, sex)) {
      // Endometrial — abnormal bleeding (urgent)
      if (screenings.endometrialAbnormalBleeding === 'yes_need_to_report') {
        suggestions.push({
          id: 'screening-endometrial-bleeding',
          category: 'screening',
          priority: 'urgent',
          title: 'Report abnormal uterine bleeding',
          description: 'Abnormal uterine bleeding should be evaluated by your doctor promptly, especially after menopause.',
        });
      }
      // Endometrial — discussion reminder
      if (notStarted(ENDOMETRIAL, screenings.endometrialDiscussion)) pushStart(ENDOMETRIAL, 'info');
    }

    // === Bone density (DEXA) screening === Separate section from cancer screening.
    if (ruleTakes(DEXA, DEXA.cardAges, age, sex)) {
      if (notStarted(DEXA, screenings.dexaScreening)) {
        pushStart(DEXA, 'attention');
      } else if (opensFollowup(DEXA, screenings.dexaResult)) {
        // Osteoporosis — use follow-up pattern
        const followup = screeningFollowup(DEXA, 'dexa_scan', screenings.dexaResult, screenings.dexaFollowupStatus, screenings.dexaFollowupDate);
        if (followup) {
          suggestions.push(followup);
        } else if (screenings.dexaLastDate) {
          pushDue(DEXA, screenings.dexaLastDate, 'dexa_scan');
        }
      } else if (screenings.dexaResult === 'awaiting') {
        // Awaiting results — no action needed
      } else if (screenings.dexaLastDate) {
        // Normal or osteopenia — result-based interval
        pushDue(DEXA, screenings.dexaLastDate, screenings.dexaResult === 'osteopenia' ? 'dexa_osteopenia' : 'dexa_normal');
      }
    }
  }

  return suggestions;
}
