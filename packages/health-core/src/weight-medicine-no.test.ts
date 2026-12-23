import { describe, it, expect } from 'vitest';
import { calculateHealthResults } from './calculations';
import { GLP1_NAMES, SGLT2I_NAMES, METFORMIN_OPTIONS, type MedicationInputs } from './types';
import { recordMedicationForm, recordMedicationWrite } from './record-medication-form';
import { medicationsToInputs, rawDose } from './mappings';
import { classifyMedicationChange, isTakingDrug } from './history-change';
import { countsForMedicationReview } from './reminders';
import { parseProposedEdit, PROPOSE_MEDICATION_EDIT_TOOL, type ProposedMedicationEdit } from './chat-edits';

const BMI_32 = { heightCm: 178, sex: 'male', birthYear: 1980, weightKg: 101.4 } as const;
const cards = (meds: MedicationInputs) => calculateHealthResults(BMI_32, 'si', meds).suggestions
  .map((s) => s.id).filter((id) => id.startsWith('weight-med-'));
const fields = (meds: MedicationInputs) => recordMedicationForm(meds).flatMap((s) => s.groups.flatMap((g) => g.fields))
  .flatMap((f) => ('key' in f ? [f] : [])) as Array<{ key: string; value?: string; options?: Array<{ value: string; label: string }> }>;

const GLP1_NO: MedicationInputs = { glp1: { drug: 'no', dose: null } };
const SGLT2I_NO: MedicationInputs = { ...GLP1_NO, sglt2i: { drug: 'no', dose: null } };

it.each(METFORMIN_OPTIONS)('US-06 AC38: Metformin $value leaves cards and the medicine questions unchanged', ({ value }) => {
  for (const basis of [{}, GLP1_NO, SGLT2I_NO]) {
    const meds = { ...basis, metformin: value };
    expect(cards(meds)).toEqual(cards(basis));
    expect(recordMedicationForm(meds)).toEqual(recordMedicationForm(basis));
  }
});

describe('US-06 AC22: "No" in weight and diabetes options', () => {
  it.each([['glp1', GLP1_NAMES], ['sglt2i', SGLT2I_NAMES], ['metformin', METFORMIN_OPTIONS]] as const)(
    'US-06 AC22: %s options include "No" just before "Not tolerated"', (key, options) => {
      const labels = options.map((o) => o.label);
      expect(labels.slice(-2)).toEqual(['No', 'Not tolerated']);
      expect(options.find((o) => o.label === 'No')?.value).toBe('no');
      if (key === 'metformin') return; // Chat only.
      const recorded = key === 'sglt2i' ? SGLT2I_NO : GLP1_NO;
      // The recorded "No" shows as itself, not as "Other (recorded)".
      expect(fields(recorded).find((f) => f.key === key)?.options?.map((o) => o.label)).toEqual(labels);
    });

  it('US-06 AC22: GLP-1 "No": its card goes, and the SGLT2 inhibitor card shows', () => {
    expect(cards({})).toEqual(['weight-med-glp1']);
    expect(cards(GLP1_NO)).toEqual(['weight-med-sglt2i']);
  });

  it('US-06 AC22: SGLT2 inhibitor "No" ends the weight steps', () => {
    expect(cards(SGLT2I_NO)).toEqual([]);
    expect(cards({ ...SGLT2I_NO, metformin: 'no' })).toEqual([]);
    expect(recordMedicationForm({ ...SGLT2I_NO, metformin: 'no' }).find((s) => s.id === 'weight-medications')?.groups
      .flatMap((g) => g.fields).flatMap((f) => ('key' in f ? [f.key] : []))).toEqual(['glp1', 'sglt2i']);
  });

  it('US-06 AC22: after "No", "Haven\'t tried yet" brings the card back', () => {
    const all = { ...SGLT2I_NO, metformin: 'no' as const };
    expect(fields(all).find((f) => f.key === 'sglt2i')?.value).toBe('no');
    expect(cards({ ...all, sglt2i: { drug: 'none', dose: null } })).toEqual(['weight-med-sglt2i']);
    expect(cards({ ...all, glp1: { drug: 'none', dose: null } })).toEqual(['weight-med-glp1']);
  });

  it('US-06 AC22: a recorded step-up answer does not block the SGLT2 inhibitor card after GLP-1 No or Not tolerated', () => {
    for (const drug of ['no', 'not_tolerated']) {
      const meds: MedicationInputs = { glp1: { drug, dose: null }, glp1Escalation: 'not_tolerated' };
      expect(cards(meds), drug).toEqual(['weight-med-sglt2i']);
    }
  });

  it.each([['statin', 'tier_1'], ['glp1', 'liraglutide'], ['sglt2i', 'ertugliflozin']])(
    'US-06 AC22: a %s answer off the dose table (%s) saves with no dose and no unit', (key, value) => {
      expect(recordMedicationWrite({}, key, value)).toEqual({ medicationKey: key, drugName: value, doseValue: null, doseUnit: null });
    });

  it.each(['glp1', 'sglt2i', 'metformin'])('US-06 AC22: %s "No" saves as no with no dose, and reads back as no', (key) => {
    const save = key === 'metformin'
      ? parseProposedEdit(PROPOSE_MEDICATION_EDIT_TOOL.name, { medicationKey: key, drugName: 'no' }) as ProposedMedicationEdit
      : recordMedicationWrite({}, key, 'no')!;
    expect(save).toMatchObject({ medicationKey: key, drugName: 'no', doseValue: null, doseUnit: null });
    const back = medicationsToInputs([save], rawDose);
    expect(key === 'metformin' ? back.metformin : back[key as 'glp1' | 'sglt2i']).toEqual(key === 'metformin' ? 'no' : { drug: 'no', dose: null });
  });

  it('US-06 AC22: "No" is not taking: no history row, no chart pin; US-23 AC17: it counts for the medication review', () => {
    expect(isTakingDrug('no')).toBe(false);
    expect(classifyMedicationChange(undefined, { medicationKey: 'metformin', drugName: 'no', doseValue: null, doseUnit: null })).toBeNull();
    expect(classifyMedicationChange({ drugName: 'none', doseValue: null, doseUnit: null }, { medicationKey: 'glp1', drugName: 'no', doseValue: null, doseUnit: null })).toBeNull();
    expect(countsForMedicationReview({ medicationKey: 'sglt2i', drugName: 'no' })).toBe(true);
  });

  it.each(['glp1', 'sglt2i'])('US-06 AC22: the chat saves "no" and "not taking" for %s as no', (medicationKey) => {
    const saved = (drugName: string) =>
      (parseProposedEdit(PROPOSE_MEDICATION_EDIT_TOOL.name, { medicationKey, drugName }) as ProposedMedicationEdit | null)?.drugName ?? null;
    expect(saved('no')).toBe('no');
    expect(saved('not taking')).toBe('no');
    expect(saved('not yet')).toBe('none');
  });

  // Deliberate: a weight medicine's own "Haven't tried yet" value is 'none', so the chat's "none" keeps it;
  // ezetimibe and the PCSK9 inhibitor have no 'none' answer, and their "none" means "no" (US-16 AC3).
  it.each([['glp1', 'none'], ['sglt2i', 'none'], ['ezetimibe', 'no'], ['pcsk9i', 'no']])(
    'US-06 AC22: the chat saves "none" for %s as %s', (medicationKey, value) => {
      expect((parseProposedEdit(PROPOSE_MEDICATION_EDIT_TOOL.name, { medicationKey, drugName: 'none' }) as ProposedMedicationEdit | null)?.drugName)
        .toBe(value);
    });
});
