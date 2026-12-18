// US-30 AC12: when a medicine answer runs its drug's cascade, and the medicine questions' intros, written once in
// health-core (medication-form.ts) for the web page and the iPhone engine. The callers' own view of it (each
// answer's writes on both clients, the drawn intro against planForms') is
// widget-src/src/components/medicine-answers-characterisation.test.tsx.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { answerCascadeOn, MEDICATION_TEXT, medicationForm, type MedicationBasis } from './medication-form';
import { lipidCascade, weightCascade } from './medication-cascades';
import type { MedicationInputs } from './types';
import type { LipidMarker } from './suggestions';

const WEIGHT = ['glp1', 'glp1_dose', 'glp1_escalation', 'sglt2i', 'sglt2i_dose', 'metformin'];
const LIPID = ['statin', 'statin_dose', 'ezetimibe', 'pcsk9i', 'bempedoic_acid', 'statin_escalation'];
const marker = (elevated: boolean): LipidMarker => ({ kind: 'ldl', label: 'LDL-c', value: 4.6, target: 1.4, elevated });
const trigger = (on: boolean) => ({ on, reasons: on ? ['elevated triglycerides'] : [] });

describe('answerCascadeOn: a weight answer follows the weight trigger, a cholesterol one the lipid marker (US-30 AC12)', () => {
  const bases = [
    ['no plan', null],
    ['neither', { lipidMarker: marker(false), weightMedTrigger: trigger(false) }],
    ['lipid only', { lipidMarker: marker(true), weightMedTrigger: trigger(false) }],
    ['weight only', { lipidMarker: null, weightMedTrigger: trigger(true) }],
    ['both', { lipidMarker: marker(true), weightMedTrigger: trigger(true) }],
  ] as const;
  it.each(bases)('%s', (_name, basis) => {
    const runs = (fields: string[]) => Object.fromEntries(fields.map((f) => [f, answerCascadeOn(f, basis)]));
    expect(runs(WEIGHT)).toEqual(Object.fromEntries(WEIGHT.map((f) => [f, !!basis?.weightMedTrigger.on])));
    expect(runs(LIPID)).toEqual(Object.fromEntries(LIPID.map((f) => [f, !!basis?.lipidMarker?.elevated])));
  });
});

describe('the medicine intros recommend only while the cascade runs and a step is suggested (US-30 AC12, AC13)', () => {
  // What a caller sees: the intro medicationForm (so planForms) puts on each section.
  const intro = (id: string, meds: MedicationInputs, basis: Partial<MedicationBasis>) => medicationForm(meds, {
    lipidMarker: null, weightMedTrigger: trigger(false), bmi: undefined, hasLipidInput: true, hasWeightInput: true, unitFor: () => 'si', ...basis,
  }).find((s) => s.id === id)?.intro;
  // Every step answered, so the plan suggests none.
  const lipidDone: MedicationInputs = { statin: { drug: 'not_tolerated', dose: null }, pcsk9i: 'yes', ezetimibe: 'yes', bempedoicAcid: 'bempedoic_acid' };
  const weightDone: MedicationInputs = { glp1: { drug: 'other', dose: null }, glp1Escalation: 'not_tolerated', sglt2i: { drug: 'empagliflozin', dose: 10 }, metformin: 'xr_1000' };
  it('the answers used for "no step" suggest none', () => {
    expect(lipidCascade(lipidDone).suggest).toEqual([]);
    expect(weightCascade(weightDone).suggest).toEqual([]);
  });
  it('cholesterol', () => {
    const lipid = (meds: MedicationInputs, lipidMarker: LipidMarker | null) => intro('lipid-medications', meds, { lipidMarker });
    expect(lipid({}, marker(true))).toMatch(/^Your LDL-c is 4\.6 mmol\/L\..* medications can be added in steps/);
    expect(lipid(lipidDone, marker(true))).toBe(MEDICATION_TEXT.lipidNeutral);
    expect(lipid({}, marker(false))).toBe(MEDICATION_TEXT.lipidNeutral);
    expect(lipid({}, null)).toBe(MEDICATION_TEXT.lipidNeutral);
  });
  it('weight', () => {
    const weight = (meds: MedicationInputs, on: boolean, bmi: number | undefined) => intro('weight-medications', meds, { weightMedTrigger: trigger(on), bmi });
    expect(weight({}, true, 32)).toMatch(/^At a BMI of 32 and elevated triglycerides/);
    expect(weight(weightDone, true, 32)).toBe(MEDICATION_TEXT.weightNeutral);
    expect(weight({}, false, 32)).toBe(MEDICATION_TEXT.weightNeutral);
    expect(weight({}, true, undefined)).toBe(MEDICATION_TEXT.weightNeutral);
  });
});

// A text check only: the clients' files, comments stripped, hold none of the rule's old copies, nor (US-30 AC13) a
// call to the intro builders: the record page uses plain medicine rows. It cannot see a copy written another way; the
// characterisation above sees what each client does.
it('the web components and the engine hold no copy of the rule or the intros (US-30 AC12, AC13)', () => {
  const code = (path: string) => readFileSync(join(__dirname, '../../..', path), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
  expect(code('widget-src/src/components/RecordSheets.tsx')).toContain('recordMedicineWrite(');
  for (const path of ['widget-src/src/components/InputPanel.tsx', 'widget-src/src/components/RecordSheets.tsx', 'widget-src/src/components/MyHealth.tsx', 'ios/engine/my-data-forms.ts', 'packages/health-core/src/record-forms.ts']) {
    for (const copy of [/\.elevated\b/, /MedTrigger\?\.on\b/, /\['glp1', 'glp1_dose'/, /\blipidTargetSentence\b/, /\bweightMedIntro\b/, /\bLIPID_MEDS_IN_STEPS\b/, /\blipidIntro\b/, /\bweightIntro\b/]) {
      expect(code(path), `${path} ${copy}`).not.toMatch(copy);
    }
  }
});
