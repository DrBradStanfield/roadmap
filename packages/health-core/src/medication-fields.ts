/** Labels and option helpers for recording medicines. */
import type { FormOption } from './input-form';

export const MEDICATION_TEXT = {
  lipidTitle: 'Your cholesterol medications',
  statinLabel: 'Statin',
  ezetimibeLabel: 'On Ezetimibe 10mg?',
  bempedoicAcidLabel: 'Bempedoic acid',
  pcsk9iLabel: 'On a PCSK9 inhibitor?',
  glp1Label: 'GLP-1 Medication',
  sglt2iLabel: 'SGLT2 Inhibitor',
  doseLabel: 'Dose',
} as const;

/** The option a recorded answer the list lacks reads as; optionsShowing puts it first. */
export const OFF_LIST_LABEL = 'Other (recorded)';

/**
 * A medication select's options, showing what the record holds (US-06 AC5):
 * an empty value reads `unrecorded` ("Not recorded"), and a value the list
 * lacks (a legacy 'tier_1', an agent's 'yes') reads "Other (recorded)", never
 * the first option. Either is shown, not pickable.
 */
export function optionsShowing(options: ReadonlyArray<{ value: string; label: string }>, recorded: string, unrecorded = 'Not recorded'): FormOption[] {
  const list = options.map(({ value, label }) => ({ value, label }));
  if (options.some((opt) => opt.value === recorded)) return list;
  const blank = recorded === '';
  return [{ value: recorded, label: blank ? unrecorded : OFF_LIST_LABEL, ...(blank ? { disabled: true } : null) }, ...list];
}

/** A dose select's options, in mg. */
export const doseOptions = (doses: number[]): FormOption[] => doses.map((dose) => ({ value: String(dose), label: `${dose}mg` }));
