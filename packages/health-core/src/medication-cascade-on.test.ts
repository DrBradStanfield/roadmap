import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lipidCascade, weightCascade } from './medication-cascades';
import type { MedicationInputs } from './types';

describe('completed medicine cascades', () => {
  // Every step answered, so the plan suggests none.
  const lipidDone: MedicationInputs = { statin: { drug: 'not_tolerated', dose: null }, pcsk9i: 'yes', ezetimibe: 'yes', bempedoicAcid: 'bempedoic_acid' };
  const weightDone: MedicationInputs = { glp1: { drug: 'other', dose: null }, glp1Escalation: 'not_tolerated', sglt2i: { drug: 'empagliflozin', dose: 10 }, metformin: 'xr_1000' };
  it('the answers used for "no step" suggest none', () => {
    expect(lipidCascade(lipidDone).suggest).toEqual([]);
    expect(weightCascade(weightDone).suggest).toEqual([]);
  });
});

// The clients record medicines without reproducing plan gates or guided intros.
it('the web components and the engine hold no copy of the rule or the intros (US-30 AC12, AC13)', () => {
  const code = (path: string) => readFileSync(join(__dirname, '../../..', path), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
  expect(code('widget-src/src/components/RecordSheets.tsx')).toContain('recordMedicineWrite(');
  for (const path of ['widget-src/src/components/InputPanel.tsx', 'widget-src/src/components/RecordSheets.tsx', 'widget-src/src/components/MyHealth.tsx', 'ios/engine/my-data-forms.ts', 'packages/health-core/src/record-forms.ts']) {
    for (const copy of [/\.elevated\b/, /MedTrigger\?\.on\b/, /\['glp1', 'glp1_dose'/, /\blipidTargetSentence\b/, /\bweightMedIntro\b/, /\bLIPID_MEDS_IN_STEPS\b/, /\blipidIntro\b/, /\bweightIntro\b/]) {
      expect(code(path), `${path} ${copy}`).not.toMatch(copy);
    }
  }
});
