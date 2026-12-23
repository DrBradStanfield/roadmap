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

export const OFF_LIST_LABEL = 'Other (recorded)';

// Never let the first option stand in for a blank or off-list answer.
// Keep the recorded value behind "Other (recorded)".
export function optionsShowing(options: ReadonlyArray<{ value: string; label: string }>, recorded: string, unrecorded = 'Not recorded'): FormOption[] {
  const list = options.map(({ value, label }) => ({ value, label }));
  if (options.some((opt) => opt.value === recorded)) return list;
  const blank = recorded === '';
  return [{ value: recorded, label: blank ? unrecorded : OFF_LIST_LABEL, ...(blank ? { disabled: true } : null) }, ...list];
}

export const doseOptions = (doses: number[]): FormOption[] => doses.map((dose) => ({ value: String(dose), label: `${dose}mg` }));
