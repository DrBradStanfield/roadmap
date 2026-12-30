// The website's My health only. Keep this out of the record plan, which the iPhone and the printed record draw.
import type { FormSection } from './input-form';
import type { TopicLayout } from './plan-sections';
import { followupStatusKey, ruleOf, type ScreeningId } from './screening-rules';

// The form asks for a follow-up only after an abnormal result, and an answer that does not count reads as blank there.
// This card shows where that question is asked and is blank or "Not yet organized": nothing is booked yet (Dr Brad's rule).
export function abnormalFollowupCards(screenings: readonly FormSection[]): TopicLayout['screenings'] {
  return screenings.flatMap((section) => section.groups).flatMap(({ id, fields }) => {
    const rule = ruleOf(id as ScreeningId);
    const value = (key: string) => fields.flatMap((f) => (f.kind === 'choice' && f.key === key ? [f.value] : []))[0];
    const test = rule.choice.options.find((o) => o.value === value(rule.choice.key))?.testName;
    const status = value(followupStatusKey(rule));
    return !test || (status !== '' && status !== 'not_organized') ? [] : [{ group: id, suggestions: [{
      id: `screening-${id}-followup`, category: 'screening', priority: 'attention', title: `Add what happened after your ${test}`,
      description: 'You recorded this result as abnormal. Add whether a follow-up is booked or done.',
    }] }];
  });
}
