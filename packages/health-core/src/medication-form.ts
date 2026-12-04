/**
 * The input form's medication questions as data (US-06): the cascades'
 * questions in the plan's own steps, their options, and what an answer
 * writes. Split out of input-form.ts (pure move); the shapes stay there.
 */
import { lipidCascade, weightCascade, type LipidStep, type WeightStep } from './medication-cascades';
import type { FormField, FormGroup, FormOption, FormSection } from './input-form';
import type { MedicationSave } from './state-edits';
import { LIPID_MEDS_IN_STEPS, lipidTargetSentence, weightMedIntro, type LipidMarker, type WeightMedicationTrigger } from './suggestions';
import {
  BEMPEDOIC_ACID_OPTIONS, EZETIMIBE_OPTIONS, GLP1_DRUGS, GLP1_NAMES, METFORMIN_OPTIONS, PCSK9I_OPTIONS,
  SGLT2I_DRUGS, SGLT2I_NAMES, STATIN_DRUGS, STATIN_NAMES,
  type MedicationInputs,
} from './types';
import type { MetricType, UnitSystem } from './units';

// ---------------------------------------------------------------------------
// Medications (US-06): the cascades' questions, in the plan's own steps
// ---------------------------------------------------------------------------

export const MEDICATION_TEXT = {
  lipidTitle: 'Your cholesterol medications',
  lipidNeutral: 'Are you currently taking any cholesterol medications? Recording these helps track your health over time. Discuss any you take with your doctor.',
  weightTitle: 'Your weight & diabetes medications',
  weightNeutral: 'Are you currently taking any weight or diabetes medications? Recording these helps track your health over time. Discuss any you take with your doctor.',
  /** A drug field's hint while the plan asks for its dose (US-06 AC8). */
  doseHint: 'Add your dose: what to discuss with your doctor next depends on it.',
  /** An escalation field's label when the plan asks no step-up question. */
  escalationRecorded: 'Higher dose or switch (recorded answer)',
  statinLabel: 'Statin',
  statinHint: 'Guidelines name statins the first medicine to consider when cholesterol stays above target. They reduce cholesterol production in the liver.',
  ezetimibeLabel: 'On Ezetimibe 10mg?',
  ezetimibeHint: (lipid: string) => `Ezetimibe works differently — it blocks cholesterol absorption in the intestine, adding ~20% more ${lipid} reduction.`,
  bempedoicAcidLabel: 'Bempedoic acid',
  bempedoicAcidHint: 'Bempedoic acid lowers cholesterol production via a different pathway than statins. It is an option when a statin is not tolerated.',
  pcsk9iLabel: 'On a PCSK9 inhibitor?',
  pcsk9iHint: (lipid: string) => `PCSK9 inhibitors help your body clear ${lipid} from the blood. They can reduce ${lipid} by ~50%.`,
  statinEscalationLabel: { increase: 'Tried increasing statin dose?', switch: 'Tried switching to a more potent statin?' },
  statinEscalationHint: {
    increase: (lipid: string) => `A higher dose may lower your ${lipid} further. An option to discuss with your doctor.`,
    switch: (lipid: string) => `A more potent statin can provide greater ${lipid} reduction at the same or lower dose. An option to discuss with your doctor.`,
  },
  glp1Label: 'GLP-1 Medication',
  glp1Hint: 'GLP-1 medications reduce appetite and improve blood sugar control.',
  glp1EscalationLabel: { increase: 'Tried increasing GLP-1 dose?', switch: 'Tried switching to Tirzepatide?' },
  glp1EscalationHint: {
    increase: 'A higher dose may improve results. An option to discuss with your doctor.',
    switch: 'Tirzepatide targets two hormones (GIP + GLP-1) and may be more effective for weight loss. An option to discuss with your doctor.',
  },
  sglt2iLabel: 'SGLT2 Inhibitor',
  sglt2iHint: 'SGLT2 inhibitors help your kidneys remove excess glucose and offer additional heart and kidney protection.',
  metforminLabel: 'Metformin',
  metforminHint: 'Metformin improves insulin sensitivity. It is well-studied and inexpensive.',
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
function optionsShowing(options: ReadonlyArray<{ value: string; label: string }>, recorded: string, unrecorded = 'Not recorded'): FormOption[] {
  const list = options.map(({ value, label }) => ({ value, label }));
  if (options.some((opt) => opt.value === recorded)) return list;
  const blank = recorded === '';
  return [{ value: recorded, label: blank ? unrecorded : OFF_LIST_LABEL, ...(blank ? { disabled: true } : null) }, ...list];
}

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

/** A dose select's options, in mg. */
const doseOptions = (doses: number[]): FormOption[] => doses.map((dose) => ({ value: String(dose), label: `${dose}mg` }));

/** What the medication questions read from the plan (the web's PlanBasis). */
export interface MedicationBasis {
  /** The plan's lipid marker, null without one or without medicines shown. */
  lipidMarker: LipidMarker | null;
  weightMedTrigger: WeightMedicationTrigger;
  bmi: number | undefined;
  /** Any lipid value entered: the cholesterol questions show without a cascade. */
  hasLipidInput: boolean;
  /** HbA1c, triglycerides, or weight with height entered: the weight questions show without a cascade. */
  hasWeightInput: boolean;
  /** The unit each metric shows in, for the lipid target sentence. */
  unitFor: (metric: MetricType) => UnitSystem;
}

/** The medication cards, as the web form shows them (InputPanel renderMedications). */
export function medicationForm(meds: MedicationInputs, basis: MedicationBasis): FormSection[] {
  const sections: FormSection[] = [];
  const lipid = lipidSection(meds, basis);
  if (lipid) sections.push(lipid);
  const weight = weightSection(meds, basis);
  if (weight) sections.push(weight);
  return sections;
}

const T = MEDICATION_TEXT;

/** The cholesterol cascade runs while the plan's lipid marker is at or above its target (US-06 AC5). */
export const lipidCascadeOn = (marker: LipidMarker | null | undefined): marker is LipidMarker & { elevated: true } => !!marker?.elevated;
/** The weight cascade runs while the plan's weight-medicine trigger is on (US-06 AC5). */
export const weightCascadeOn = (trigger: WeightMedicationTrigger | null | undefined): trigger is WeightMedicationTrigger & { on: true } => !!trigger?.on;

const WEIGHT_FIELDS = ['glp1', 'glp1_dose', 'glp1_escalation', 'sglt2i', 'sglt2i_dose', 'metformin'];
/** Whether an answer to `field` (a key of `medicationForm`'s fields) runs its drug's cascade, the flag
 *  `medicationWrites` takes: a weight question's while the weight trigger is on, a cholesterol one's while
 *  the lipid marker is elevated. */
export function answerCascadeOn(field: string, basis: { lipidMarker?: LipidMarker | null; weightMedTrigger?: WeightMedicationTrigger } | null): boolean {
  return WEIGHT_FIELDS.includes(field) ? weightCascadeOn(basis?.weightMedTrigger) : lipidCascadeOn(basis?.lipidMarker);
}

/** The cholesterol questions' intro. It recommends only while the plan shows a step's card: with every
 *  step answered the marker stays elevated and the plan shows none. */
function lipidIntro(marker: LipidMarker | null | undefined, suggest: readonly LipidStep[], unitFor: (metric: MetricType) => UnitSystem): string {
  return lipidCascadeOn(marker) && suggest.length > 0 ? `${lipidTargetSentence(marker, unitFor)} ${LIPID_MEDS_IN_STEPS}` : T.lipidNeutral;
}

/** The weight questions' intro, which recommends on the same terms as the cholesterol one. */
function weightIntro(trigger: WeightMedicationTrigger | null | undefined, bmi: number | undefined, suggest: readonly WeightStep[]): string {
  return weightCascadeOn(trigger) && suggest.length > 0 && bmi !== undefined ? weightMedIntro(bmi, trigger.reasons) : T.weightNeutral;
}

function lipidSection(meds: MedicationInputs, basis: MedicationBasis): FormSection | null {
  const marker = basis.lipidMarker;
  const cascadeMode = lipidCascadeOn(marker);
  if (!cascadeMode && !basis.hasLipidInput) return null;
  const cascade = lipidCascade(meds);
  const statinDrug = meds.statin?.drug ?? 'none';
  const statinDose = meds.statin?.dose ?? null;
  const doses = STATIN_DRUGS[statinDrug]?.doses ?? [];
  const lipidName = marker?.label ?? '';

  const statin: FormField[] = [{
    kind: 'choice', key: 'statin', label: T.statinLabel, options: optionsShowing(STATIN_NAMES, statinDrug), value: statinDrug,
    ...(cascadeMode ? { hint: cascade.suggest.includes('statin-dose') ? T.doseHint : T.statinHint } : null),
  }];
  if (doses.length > 0) {
    const dose = statinDose === null ? '' : String(statinDose);
    statin.push({ kind: 'choice', key: 'statin_dose', label: T.doseLabel, options: optionsShowing(doseOptions(doses), dose, 'Add dose'), value: dose });
  }
  const ezetimibe = meds.ezetimibe || 'not_yet';
  const ezetimibeField: FormField = { kind: 'choice', key: 'ezetimibe', label: T.ezetimibeLabel, options: optionsShowing(EZETIMIBE_OPTIONS, ezetimibe), value: ezetimibe };
  const bempedoic = meds.bempedoicAcid || 'not_yet';
  const bempedoicField: FormField = { kind: 'choice', key: 'bempedoic_acid', label: T.bempedoicAcidLabel, options: optionsShowing(BEMPEDOIC_ACID_OPTIONS, bempedoic), value: bempedoic };
  const pcsk9i = meds.pcsk9i || 'not_yet';
  const pcsk9iField: FormField = { kind: 'choice', key: 'pcsk9i', label: T.pcsk9iLabel, options: optionsShowing(PCSK9I_OPTIONS, pcsk9i), value: pcsk9i };

  if (!cascadeMode) {
    return { id: 'lipid-medications', title: T.lipidTitle, intro: T.lipidNeutral, groups: [
      { id: 'statin', title: '', notes: [], fields: statin },
      { id: 'ezetimibe', title: '', notes: [], fields: [ezetimibeField] },
      { id: 'bempedoic_acid', title: '', notes: [], fields: [bempedoicField] },
      { id: 'pcsk9i', title: '', notes: [], fields: [pcsk9iField] },
    ] };
  }

  // Progressive disclosure opens the plan's next step; a step that holds a
  // recorded value always shows (US-06 AC7). The steps show in the plan's
  // order: with the statin not tolerated, the PCSK9 inhibitor comes before
  // ezetimibe, and bempedoic acid comes last (US-06 AC20).
  const groups: FormGroup[] = [{ id: 'statin', title: '', notes: [], fields: statin }];
  const ezetimibeGroups: FormGroup[] = cascade.ezetimibeReached || meds.ezetimibe !== undefined
    ? [{ id: 'ezetimibe', title: '', notes: [], fields: [{ ...ezetimibeField, hint: T.ezetimibeHint(lipidName) }] }] : [];
  const pcsk9iGroups: FormGroup[] = cascade.pcsk9iReached || meds.pcsk9i !== undefined
    ? [{ id: 'pcsk9i', title: '', notes: [], fields: [{ ...pcsk9iField, hint: T.pcsk9iHint(lipidName) }] }] : [];
  const step = cascade.escalation;
  const escalationGroups: FormGroup[] = [];
  if (step || meds.statinEscalation !== undefined) {
    const value = meds.statinEscalation || 'not_yet';
    escalationGroups.push({ id: 'statin_escalation', title: '', notes: [], fields: [{
      kind: 'choice', key: 'statin_escalation', label: step ? T.statinEscalationLabel[step] : T.escalationRecorded,
      options: optionsShowing(escalationOptions(step), value), value,
      ...(step ? { hint: T.statinEscalationHint[step](lipidName) } : null),
    }] });
  }
  if (statinDrug === 'not_tolerated') groups.push(...pcsk9iGroups, ...ezetimibeGroups, ...escalationGroups);
  else groups.push(...ezetimibeGroups, ...escalationGroups, ...pcsk9iGroups);
  if (cascade.bempedoicAcidReached || meds.bempedoicAcid !== undefined) {
    groups.push({ id: 'bempedoic_acid', title: '', notes: [], fields: [{ ...bempedoicField, hint: T.bempedoicAcidHint }] });
  }
  return { id: 'lipid-medications', title: T.lipidTitle, intro: lipidIntro(marker, cascade.suggest, basis.unitFor), groups };
}

function weightSection(meds: MedicationInputs, basis: MedicationBasis): FormSection | null {
  const trigger = basis.weightMedTrigger;
  const cascadeMode = weightCascadeOn(trigger);
  if (!cascadeMode && !basis.hasWeightInput) return null;
  const cascade = weightCascade(meds);

  const glp1Drug = meds.glp1?.drug ?? 'none';
  const glp1Dose = meds.glp1?.dose ?? null;
  const glp1: FormField[] = [{
    kind: 'choice', key: 'glp1', label: T.glp1Label, options: optionsShowing(GLP1_NAMES, glp1Drug), value: glp1Drug,
    ...(cascadeMode ? { hint: cascade.suggest.includes('glp1-dose') ? T.doseHint : T.glp1Hint } : null),
  }];
  const glp1Doses = GLP1_DRUGS[glp1Drug]?.doses ?? [];
  if (glp1Doses.length > 0) {
    const dose = glp1Dose === null ? '' : String(glp1Dose);
    glp1.push({ kind: 'choice', key: 'glp1_dose', label: T.doseLabel, options: optionsShowing(doseOptions(glp1Doses), dose, 'Add dose'), value: dose });
  }
  const sglt2iDrug = meds.sglt2i?.drug ?? 'none';
  const sglt2iDose = meds.sglt2i?.dose ?? null;
  const sglt2i: FormField[] = [{
    kind: 'choice', key: 'sglt2i', label: T.sglt2iLabel, options: optionsShowing(SGLT2I_NAMES, sglt2iDrug), value: sglt2iDrug,
    ...(cascadeMode ? { hint: T.sglt2iHint } : null),
  }];
  const sglt2iDoses = SGLT2I_DRUGS[sglt2iDrug]?.doses ?? [];
  if (sglt2iDoses.length > 0) {
    const dose = sglt2iDose === null ? '' : String(sglt2iDose);
    sglt2i.push({ kind: 'choice', key: 'sglt2i_dose', label: T.doseLabel, options: optionsShowing(doseOptions(sglt2iDoses), dose, 'Add dose'), value: dose });
  }
  const metformin = meds.metformin || 'none';
  const metforminField: FormField = {
    kind: 'choice', key: 'metformin', label: T.metforminLabel, options: optionsShowing(METFORMIN_OPTIONS, metformin), value: metformin,
    ...(cascadeMode ? { hint: T.metforminHint } : null),
  };

  if (!cascadeMode) {
    return { id: 'weight-medications', title: T.weightTitle, intro: T.weightNeutral, groups: [
      { id: 'glp1', title: '', notes: [], fields: glp1 },
      { id: 'sglt2i', title: '', notes: [], fields: sglt2i },
      { id: 'metformin', title: '', notes: [], fields: [metforminField] },
    ] };
  }

  const groups: FormGroup[] = [{ id: 'glp1', title: '', notes: [], fields: glp1 }];
  const step = cascade.escalation;
  if (step || meds.glp1Escalation !== undefined) {
    const value = meds.glp1Escalation || 'not_yet';
    groups.push({ id: 'glp1_escalation', title: '', notes: [], fields: [{
      kind: 'choice', key: 'glp1_escalation', label: step ? T.glp1EscalationLabel[step] : T.escalationRecorded,
      options: optionsShowing(escalationOptions(step), value), value,
      ...(step ? { hint: T.glp1EscalationHint[step] } : null),
    }] });
  }
  if (cascade.sglt2iReached || meds.sglt2i !== undefined) groups.push({ id: 'sglt2i', title: '', notes: [], fields: sglt2i });
  if (cascade.metforminReached || meds.metformin !== undefined) groups.push({ id: 'metformin', title: '', notes: [], fields: [metforminField] });
  return { id: 'weight-medications', title: T.weightTitle, intro: weightIntro(trigger, basis.bmi, cascade.suggest), groups };
}

/**
 * What one medication answer writes, in order (the web form's onChange rules).
 * A drug on the dose table picks its first dose, any other answer none; a drug or dose change in a cascade
 * resets that drug's own escalation answer and writes no other medication
 * (US-06 AC7); "yes" to ezetimibe records the 10mg its question states; to a PCSK9
 * inhibitor, 'yes' and no dose, as it asks none (US-06 AC24). `field` is a key of `medicationForm`'s fields.
 */
export function medicationWrites(meds: MedicationInputs, cascadeMode: boolean, field: string, value: string): MedicationSave[] {
  const save = (medicationKey: string, drugName: string, doseValue: number | null = null, doseUnit: string | null = null): MedicationSave =>
    ({ medicationKey, drugName, doseValue, doseUnit });
  const reset = (key: 'statin_escalation' | 'glp1_escalation', recorded: string | undefined) =>
    cascadeMode && recorded ? [save(key, 'not_yet')] : [];
  const pickDrug = (key: string, drugs: Record<string, { doses: number[] }>) =>
    Object.prototype.hasOwnProperty.call(drugs, value) ? save(key, value, drugs[value].doses[0], 'mg') : save(key, value);
  switch (field) {
    case 'statin': return [...reset('statin_escalation', meds.statinEscalation), pickDrug('statin', STATIN_DRUGS)];
    case 'statin_dose': return [...reset('statin_escalation', meds.statinEscalation), save('statin', meds.statin?.drug ?? 'none', parseInt(value, 10), 'mg')];
    case 'ezetimibe': return [value === 'yes' ? save('ezetimibe', 'ezetimibe', 10, 'mg') : save('ezetimibe', value)];
    case 'pcsk9i': return [save('pcsk9i', value)];
    case 'bempedoic_acid':
      return [value === 'bempedoic_acid' || value === 'bempedoic_acid_ezetimibe' ? save('bempedoic_acid', value, 180, 'mg') : save('bempedoic_acid', value)];
    case 'statin_escalation': case 'glp1_escalation': return [save(field, value)];
    case 'glp1': return [...reset('glp1_escalation', meds.glp1Escalation), pickDrug('glp1', GLP1_DRUGS)];
    case 'glp1_dose': return [...reset('glp1_escalation', meds.glp1Escalation), save('glp1', meds.glp1?.drug ?? 'none', Number(value), 'mg')];
    case 'sglt2i': return [pickDrug('sglt2i', SGLT2I_DRUGS)];
    case 'sglt2i_dose': return [save('sglt2i', meds.sglt2i?.drug ?? 'none', Number(value), 'mg')];
    case 'metformin': return [save('metformin', value)];
    default: return [];
  }
}
