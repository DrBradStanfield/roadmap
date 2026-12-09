/**
 * The record profile's medicine form (US-77): a plain form over the drug keys, both
 * sections always shown, with the full form's labels, options and dose lists and none
 * of its cascade, step hints or escalation questions. An answer's rows go through
 * record-writes.ts saveRecordMedication, which applies the full form's own reset.
 */
import type { FormField, FormSection } from './input-form';
import { doseOptions, MEDICATION_TEXT as T, optionsShowing } from './medication-fields';
import type { RecordDrugKey } from './record-writes';
import type { MedicationSave } from './state-edits';
import {
  BEMPEDOIC_ACID_OPTIONS, EZETIMIBE_OPTIONS, GLP1_DRUGS, GLP1_NAMES, PCSK9I_OPTIONS,
  SGLT2I_DRUGS, SGLT2I_NAMES, STATIN_DRUGS, STATIN_NAMES,
  type MedicationInputs,
} from './types';

const group = (id: string, fields: FormField[]) => ({ id, title: '', notes: [], fields });

/** A drug question and, while the drug has a dose list, its dose question. */
function drugFields(key: string, names: ReadonlyArray<{ value: string; label: string }>, label: string,
  drugs: Record<string, { doses: number[] }>, held: { drug: string; dose: number | null } | undefined): FormField[] {
  const drug = held?.drug ?? 'none';
  const fields: FormField[] = [{ kind: 'choice', key, label, options: optionsShowing(names, drug), value: drug }];
  const doses = drugs[drug]?.doses ?? [];
  if (doses.length > 0) {
    const dose = held?.dose == null ? '' : String(held.dose);
    fields.push({ kind: 'choice', key: `${key}_dose`, label: T.doseLabel, options: optionsShowing(doseOptions(doses), dose, 'Add dose'), value: dose });
  }
  return fields;
}

const answer = (options: ReadonlyArray<{ value: string; label: string }>, key: string, label: string, value: string): FormField =>
  ({ kind: 'choice', key, label, options: optionsShowing(options, value), value });

/** The weight section's own title in the record profile (Brad 2026-12-09): no "Your", so it fits one line. */
export const RECORD_WEIGHT_MEDS_TITLE = 'Weight & blood sugar medications';

/** The two medicine sections, with the full form's ids, every adult the same: plain recording fields, no intro
 *  banner and no hint (Brad 2026-12-09). The weight section asks GLP-1 and SGLT2 inhibitor only; a held metformin row
 *  stays in the file, untouched and not drawn (Brad 2026-12-09). */
export function recordMedicationForm(meds: MedicationInputs): FormSection[] {
  return [
    { id: 'lipid-medications', title: T.lipidTitle, intro: '', groups: [
      group('statin', drugFields('statin', STATIN_NAMES, T.statinLabel, STATIN_DRUGS, meds.statin)),
      group('ezetimibe', [answer(EZETIMIBE_OPTIONS, 'ezetimibe', T.ezetimibeLabel, meds.ezetimibe || 'not_yet')]),
      group('bempedoic_acid', [answer(BEMPEDOIC_ACID_OPTIONS, 'bempedoic_acid', T.bempedoicAcidLabel, meds.bempedoicAcid || 'not_yet')]),
      group('pcsk9i', [answer(PCSK9I_OPTIONS, 'pcsk9i', T.pcsk9iLabel, meds.pcsk9i || 'not_yet')]),
    ] },
    { id: 'weight-medications', title: RECORD_WEIGHT_MEDS_TITLE, intro: '', groups: [
      group('glp1', drugFields('glp1', GLP1_NAMES, T.glp1Label, GLP1_DRUGS, meds.glp1)),
      group('sglt2i', drugFields('sglt2i', SGLT2I_NAMES, T.sglt2iLabel, SGLT2I_DRUGS, meds.sglt2i)),
    ] },
  ];
}

export type RecordMedicationSave = MedicationSave & { medicationKey: RecordDrugKey };

/**
 * The row one answer writes: the full form's own rule (medicationWrites) less its
 * escalation resets, which saveRecordMedication applies. A drug on the dose table
 * picks its first dose; "yes" to ezetimibe records the 10mg its question states;
 * bempedoic acid records its 180mg. `field` is a key of `recordMedicationForm`'s fields.
 */
export function recordMedicationWrite(meds: MedicationInputs, field: string, value: string): RecordMedicationSave | null {
  const save = (medicationKey: RecordDrugKey, drugName: string, doseValue: number | null = null, doseUnit: string | null = null): RecordMedicationSave =>
    ({ medicationKey, drugName, doseValue, doseUnit });
  const pickDrug = (key: RecordDrugKey, drugs: Record<string, { doses: number[] }>) =>
    Object.prototype.hasOwnProperty.call(drugs, value) ? save(key, value, drugs[value].doses[0], 'mg') : save(key, value);
  switch (field) {
    case 'statin': return pickDrug('statin', STATIN_DRUGS);
    case 'statin_dose': return save('statin', meds.statin?.drug ?? 'none', parseInt(value, 10), 'mg');
    case 'ezetimibe': return value === 'yes' ? save('ezetimibe', 'ezetimibe', 10, 'mg') : save('ezetimibe', value);
    case 'pcsk9i': return save('pcsk9i', value);
    case 'bempedoic_acid':
      return value === 'bempedoic_acid' || value === 'bempedoic_acid_ezetimibe' ? save('bempedoic_acid', value, 180, 'mg') : save('bempedoic_acid', value);
    case 'glp1': return pickDrug('glp1', GLP1_DRUGS);
    case 'glp1_dose': return save('glp1', meds.glp1?.drug ?? 'none', Number(value), 'mg');
    case 'sglt2i': return pickDrug('sglt2i', SGLT2I_DRUGS);
    case 'sglt2i_dose': return save('sglt2i', meds.sglt2i?.drug ?? 'none', Number(value), 'mg');
    default: return null;
  }
}
