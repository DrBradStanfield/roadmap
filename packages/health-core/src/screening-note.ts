// The note Cancer screening shows where no screening question applies (US-62 AC41). The iPhone's
// approved words, the one copy both clients read: the web's plan-forms.ts and the iPhone engine's
// my-data-forms.ts buildForms (US-62 AC42).
import type { FormSection } from './input-form';

/** The note, or null while any screening question applies. */
export function screeningNote(age: number | undefined, sex: string | undefined, screenings: readonly FormSection[]): string | null {
  return screenings.length > 0 ? null
    : age === undefined ? 'Screening questions appear once your sex, birth year and height are in About you.'
      // US-07 AC8: with no sex, the sexed questions wait for it; "at your age and sex" would be wrong.
      : sex === undefined ? 'Some screening questions depend on your sex. Add it in About you.'
        : 'No screening questions apply at your age and sex yet.';
}
