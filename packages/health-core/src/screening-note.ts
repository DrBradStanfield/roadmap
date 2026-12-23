import type { FormSection } from './input-form';

export function screeningNote(age: number | undefined, sex: string | undefined, screenings: readonly FormSection[]): string | null {
  return screenings.length > 0 ? null
    : age === undefined ? 'Screening questions appear once your sex, birth year and height are in About you.'
      // Without sex, some questions are still waiting. "At your age and sex" would be wrong.
      : sex === undefined ? 'Some screening questions depend on your sex. Add it in About you.'
        : 'No screening questions apply at your age and sex yet.';
}
