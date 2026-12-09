/**
 * The medication questions' words and option helpers, shared by the full form (medication-form.ts)
 * and the record form (record-medication-form.ts). Moved out of medication-form.ts word for word, so
 * the record form needs none of the cascades.
 */
import type { FormOption } from './input-form';

// ---------------------------------------------------------------------------
// Medications (US-06): the cascades' questions, in the plan's own steps
// ---------------------------------------------------------------------------

export const MEDICATION_TEXT = {
  lipidTitle: 'Your cholesterol medications',
  weightTitle: 'Your weight & blood sugar medications',
  /** An escalation field's label when the plan asks no step-up question. */
  escalationRecorded: 'Higher dose or switch (recorded answer)',
  statinLabel: 'Statin',
  ezetimibeLabel: 'On Ezetimibe 10mg?',
  bempedoicAcidLabel: 'Bempedoic acid',
  pcsk9iLabel: 'On a PCSK9 inhibitor?',
  statinEscalationLabel: { increase: 'Tried increasing statin dose?', switch: 'Tried switching to a more potent statin?' },
  glp1Label: 'GLP-1 Medication',
  glp1EscalationLabel: { increase: 'Tried increasing GLP-1 dose?', switch: 'Tried switching to Tirzepatide?' },
  sglt2iLabel: 'SGLT2 Inhibitor',
  metforminLabel: 'Metformin',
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
