// The escalation answers' options (US-06 AC5, AC7). Moved verbatim out of
// medication-form.ts, which imports them from here, so a caller can import
// them without the medicine cascades and the suggestion engine.
import type { FormOption } from './input-form';

/**
 * An escalation answer's options: the plan's words while it asks the question
 * (`step`); neutral when it does not, so a recorded answer never pitches a
 * step up the plan is not suggesting (US-06 AC5, AC7).
 */
export function escalationOptions(step: 'increase' | 'switch' | null): FormOption[] {
  return [
    { value: 'not_yet', label: step ? 'Not yet' : 'Not tried' },
    { value: 'not_tolerated', label: step === 'increase' ? "Didn't tolerate a higher dose" : step === 'switch' ? "Didn't tolerate switching" : "Didn't tolerate" },
  ];
}
