// US-67 AC2b: a chat medication dose stated in micrograms is saved in mg, the
// unit the plan, the medicine row and its sheet read every dose in.
// "250 micrograms of Ozempic" is the 0.25 mg starting dose, not 250 mg.
import { describe, expect, it } from 'vitest';
import { parseProposedEdit, PROPOSE_MEDICATION_EDIT_TOOL } from './chat-edits';
import { medicationsToInputs } from './mappings';
import { weightCascade } from './medication-cascades';
import { recordMedicineRows } from './record-medicine-rows';
import { sheetStart } from './record-medicine-sheet';

const MED = PROPOSE_MEDICATION_EDIT_TOOL.name;
const parse = (medicationKey: string, drugName: string, doseValue: number, doseUnit?: string) => {
  const edit = parseProposedEdit(MED, { medicationKey, drugName, doseValue, ...(doseUnit === undefined ? {} : { doseUnit }) });
  if (edit?.kind !== 'medication') throw new Error('not a medication edit');
  return edit;
};
/** The row the chat saves from a confirmed edit, read by each reader. */
function readers(edit: ReturnType<typeof parse>) {
  const row = { medicationKey: edit.medicationKey, drugName: edit.drugName, doseValue: edit.doseValue, doseUnit: edit.doseUnit };
  const shown = recordMedicineRows([row]).find((r) => r.key === edit.medicationKey)!;
  return { escalation: weightCascade(medicationsToInputs([row])).escalation, summary: shown.summary, sheet: sheetStart(shown).dose };
}

describe('US-67 AC2b: a chat dose in micrograms is saved in mg', () => {
  it.each([
    'mcg', 'MCG', ' mcg ', 'micrograms', 'microgram', 'Micrograms', 'micro grams', 'µg', 'μg', 'ug', 'UG',
  ])('semaglutide 250 "%s" is saved as 0.25 mg, and every reader offers the dose increase', (unit) => {
    const edit = parse('glp1', 'semaglutide_injection', 250, unit);
    expect([edit.doseValue, edit.doseUnit]).toEqual([0.25, 'mg']);
    expect(readers(edit)).toEqual({ escalation: 'increase', summary: 'Semaglutide injection 0.25 mg', sheet: { kind: 'listed', mg: 0.25 } });
  });

  it.each([
    ['glp1', 'semaglutide_injection', 2400, 2.4],
    ['glp1', 'semaglutide_injection', 1700, 1.7],
    ['glp1', 'semaglutide_injection', 700, 0.7], // 700 × 0.001 is 0.7000000000000001; 700 / 1000 is 0.7
    ['glp1', 'tirzepatide', 2500, 2.5],
    ['statin', 'atorvastatin', 20000, 20],
    ['sglt2i', 'empagliflozin', 10000, 10],
  ])('%s %s %s mcg is saved as %s mg', (key, drug, mcg, mg) => {
    const edit = parse(key, drug, mcg, 'mcg');
    expect([edit.doseValue, edit.doseUnit]).toEqual([mg, 'mg']);
  });

  it('the top dose in micrograms is still the top dose: the plan offers the switch', () => {
    expect(readers(parse('glp1', 'semaglutide_injection', 2400, 'mcg')).escalation).toBe('switch');
  });

  it.each([
    [0.25, 'mg', 0.25, 'mg'],
    [250, 'mg', 250, 'mg'], // a dose stated in mg is never rescaled
    [0.25, 'milligrams', 0.25, 'milligrams'],
    [0.25, 'mg/week', 0.25, 'mg/week'],
    [0.25, undefined, 0.25, null],
  ])('control: %s %s is kept as %s %s', (dose, unit, value, savedUnit) => {
    const edit = parse('glp1', 'semaglutide_injection', dose, unit);
    expect([edit.doseValue, edit.doseUnit]).toEqual([value, savedUnit]);
  });

  it('control: a unit with no dose is kept as stated, with no dose', () => {
    const edit = parseProposedEdit(MED, { medicationKey: 'glp1', drugName: 'semaglutide_injection', doseUnit: 'mcg' });
    expect(edit).toMatchObject({ kind: 'medication', doseValue: null, doseUnit: 'mcg' });
  });

  it('control: 0.25 mg offers the increase in every reader', () => {
    expect(readers(parse('glp1', 'semaglutide_injection', 0.25, 'mg')))
      .toEqual({ escalation: 'increase', summary: 'Semaglutide injection 0.25 mg', sheet: { kind: 'listed', mg: 0.25 } });
  });
});
