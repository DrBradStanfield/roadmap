// US-30 AC12: when a medicine answer runs its drug's cascade, and the medicine questions' intros, written once in
// health-core (medication-form.ts) for the web page and the iPhone engine. The callers' own view of it (each
// answer's writes on both clients, the drawn intro against planForms') is
// widget-src/src/components/medicine-answers-characterisation.test.tsx.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { answerCascadeOn, lipidIntro, MEDICATION_TEXT, weightIntro } from './medication-form';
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

describe('the medicine intros recommend only while the cascade runs and a step is suggested (US-30 AC12)', () => {
  const si = () => 'si' as const;
  it('cholesterol', () => {
    expect(lipidIntro(marker(true), ['statin'], si)).toMatch(/^Your LDL-c is 4\.6 mmol\/L\..* medications can be added in steps/);
    expect(lipidIntro(marker(true), [], si)).toBe(MEDICATION_TEXT.lipidNeutral);
    expect(lipidIntro(marker(false), ['statin'], si)).toBe(MEDICATION_TEXT.lipidNeutral);
    expect(lipidIntro(null, ['statin'], si)).toBe(MEDICATION_TEXT.lipidNeutral);
  });
  it('weight', () => {
    expect(weightIntro(trigger(true), 32, ['glp1'])).toMatch(/^At a BMI of 32 and elevated triglycerides/);
    expect(weightIntro(trigger(true), 32, [])).toBe(MEDICATION_TEXT.weightNeutral);
    expect(weightIntro(trigger(false), 32, ['glp1'])).toBe(MEDICATION_TEXT.weightNeutral);
    expect(weightIntro(trigger(true), undefined, ['glp1'])).toBe(MEDICATION_TEXT.weightNeutral);
  });
});

// A text check only: the clients' files, comments stripped, hold none of the rule's old copies, nor (US-30 AC13) a
// call to the intro builders: the web draws planForms' intro. It cannot see a copy written another way; the
// characterisation above sees what each client does.
it('the web components and the engine hold no copy of the rule or the intros (US-30 AC12, AC13)', () => {
  const code = (path: string) => readFileSync(join(__dirname, '../../..', path), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
  for (const path of ['widget-src/src/components/InputPanel.tsx', 'widget-src/src/components/LipidMedications.tsx', 'widget-src/src/components/WeightMedications.tsx', 'ios/engine/my-data-forms.ts']) {
    for (const copy of [/\.elevated\b/, /MedTrigger\?\.on\b/, /\['glp1', 'glp1_dose'/, /\blipidTargetSentence\b/, /\bweightMedIntro\b/, /\bLIPID_MEDS_IN_STEPS\b/, /\blipidIntro\b/, /\bweightIntro\b/]) {
      expect(code(path), `${path} ${copy}`).not.toMatch(copy);
    }
  }
});
