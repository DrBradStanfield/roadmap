// US-67 AC2b: a chat medication dose stated in micrograms is saved in mg, the
// unit the plan, the medicine row and its sheet read every dose in, when the mg
// is a plausible dose of that medicine (the rule this change chose: not below a
// tenth of its lowest listed dose). mg with a per-week or per-day suffix saves
// as mg. Any other unit, or micrograms of a drug with no listed doses, saves
// nothing: the chat is told to ask the person.
import { describe, expect, it } from 'vitest';
import { medicationDoseAsk, parseProposedEdit, parseProposedEdits, PROPOSE_MEDICATION_EDIT_TOOL } from './chat-edits';
import { DOSE_UNIT_ASK } from './chat-edit-dose';
import { roadmapToolResults } from './run-roadmap';
import { medicationsToInputs, rawDose } from './mappings';
import { weightCascade } from './medication-cascades';
import { recordMedicineRows } from './record-medicine-rows';
import { sheetStart } from './record-medicine-sheet';

const MED = PROPOSE_MEDICATION_EDIT_TOOL.name;
const input = (medicationKey: string, drugName: string, doseValue: number, doseUnit?: string) =>
  ({ medicationKey, drugName, doseValue, ...(doseUnit === undefined ? {} : { doseUnit }) });
const parse = (medicationKey: string, drugName: string, doseValue: number, doseUnit?: string) => {
  const edit = parseProposedEdit(MED, input(medicationKey, drugName, doseValue, doseUnit));
  if (edit?.kind !== 'medication') throw new Error('not a medication edit');
  return edit;
};
/** The row the chat saves from a confirmed edit, read by each reader. */
function readers(edit: ReturnType<typeof parse>) {
  const row = { medicationKey: edit.medicationKey, drugName: edit.drugName, doseValue: edit.doseValue, doseUnit: edit.doseUnit };
  const shown = recordMedicineRows([row]).find((r) => r.key === edit.medicationKey)!;
  return { escalation: weightCascade(medicationsToInputs([row], rawDose)).escalation, summary: shown.summary, sheet: sheetStart(shown).dose };
}
/** One proposal through the chat round (the live chat's): the tool_result the model gets, and the edits the reply carries. */
function round(raw: ReturnType<typeof input>) {
  const blocks = [{ type: 'tool_use', id: 't1', name: MED, input: raw }];
  const results = roadmapToolResults(blocks, {}, undefined, false, false);
  return { ask: results?.results[0].content ?? null, saved: parseProposedEdits(blocks) };
}

describe('US-67 AC2b: a chat dose in micrograms is saved in mg when it is a plausible dose', () => {
  it.each([
    'mcg', 'MCG', ' mcg ', 'micrograms', 'microgram', 'Micrograms', 'micro grams', 'µg', 'μg', 'ug', 'UG',
  ])('semaglutide 250 "%s" is saved as 0.25 mg, and every reader offers the dose increase', (unit) => {
    const edit = parse('glp1', 'semaglutide_injection', 250, unit);
    expect([edit.doseValue, edit.doseUnit]).toEqual([0.25, 'mg']);
    expect(readers(edit)).toEqual({ escalation: 'increase', summary: 'Semaglutide injection 0.25 mg', sheet: { kind: 'listed', mg: 0.25 } });
    expect(round(input('glp1', 'semaglutide_injection', 250, unit))).toEqual({ ask: null, saved: [edit] });
  });

  it.each([
    ['glp1', 'semaglutide_injection', 2400, 2.4],
    ['glp1', 'semaglutide_injection', 1700, 1.7],
    ['glp1', 'semaglutide_injection', 700, 0.7], // 700 × 0.001 is 0.7000000000000001; 700 / 1000 is 0.7
    ['glp1', 'semaglutide_injection', 25, 0.025], // a tenth of the lowest listed 0.25 mg: still plausible
    ['glp1', 'Ozempic', 250, 0.25], // the brand saves as its listed drug, whose doses decide
    ['glp1', 'tirzepatide', 250, 0.25], // a tenth of the lowest listed 2.5 mg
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
    // below a tenth of the lowest listed dose
    ['glp1', 'semaglutide_injection', 24, 'mcg'],
    ['glp1', 'tirzepatide', 249, 'mcg'],
    ['statin', 'atorvastatin', 999, 'mcg'],
    ['sglt2i', 'empagliflozin', 999, 'µg'],
    // a drug with no dose in the three dose tables (ezetimibe's one dose is on the medicine sheet, not in them)
    ['glp1', 'liraglutide', 1200, 'mcg'],
    ['glp1', 'other', 250, 'mcg'],
    ['ezetimibe', 'yes', 10000, 'mcg'],
    // neither mg nor a microgram spelling
    ...['mcg/week', 'mcg/day', 'mcg weekly', 'microgramme', 'microgrammes', 'mcgs', 'g', 'units', 'mg per week', 'ml']
      .map((unit) => ['glp1', 'semaglutide_injection', 250, unit]),
  ] as Array<[string, string, number, string]>)('%s %s %s %s: nothing is saved and the chat asks the person', (key, drug, dose, unit) => {
    expect(parseProposedEdit(MED, input(key, drug, dose, unit))).toBeNull();
    expect(medicationDoseAsk(MED, input(key, drug, dose, unit))).toBe(DOSE_UNIT_ASK);
    expect(round(input(key, drug, dose, unit))).toEqual({ ask: DOSE_UNIT_ASK, saved: [] });
  });

  it.each([
    [0.25, 'mg', 0.25, 'mg'],
    [250, 'mg', 250, 'mg'], // a dose stated in mg is never rescaled
    [0.25, 'MG', 0.25, 'MG'],
    [0.25, ' mg ', 0.25, ' mg '],
    [0.25, 'milligrams', 0.25, 'milligrams'],
    [0.25, 'milligram', 0.25, 'milligram'],
    [0.25, undefined, 0.25, null],
    ...['mg/week', 'mg/day', 'mg weekly', 'mg daily', ' MG / Week '].map((u) => [0.25, u, 0.25, 'mg']), // the suffix keeps the number
  ] as Array<[number, string | undefined, number, string | null]>)('control: %s %s is kept as %s %s and nothing asks', (dose, unit, value, savedUnit) => {
    const edit = parse('glp1', 'semaglutide_injection', dose, unit);
    expect([edit.doseValue, edit.doseUnit]).toEqual([value, savedUnit]);
    expect(round(input('glp1', 'semaglutide_injection', dose, unit))).toEqual({ ask: null, saved: [edit] });
  });

  it.each(['mcg', 'units', 'mg/week'])('a dose read from the drug name ("Ozempic 0.25mg") saves in mg, whatever the unit "%s"', (doseUnit) => {
    const raw = { medicationKey: 'glp1', drugName: 'Ozempic 0.25mg', doseUnit };
    expect(parseProposedEdit(MED, raw)).toEqual({ kind: 'medication', medicationKey: 'glp1', drugName: 'semaglutide_injection', doseValue: 0.25, doseUnit: 'mg' });
    expect(medicationDoseAsk(MED, raw)).toBeNull();
  });

  it('control: a unit with no dose, and metformin, are kept as before and nothing asks', () => {
    const noDose = { medicationKey: 'glp1', drugName: 'semaglutide_injection', doseUnit: 'mcg/week' };
    expect(parseProposedEdit(MED, noDose)).toMatchObject({ kind: 'medication', doseValue: null, doseUnit: 'mcg/week' });
    expect(medicationDoseAsk(MED, noDose)).toBeNull();
    const metformin = input('metformin', 'ir_500', 500, 'units');
    expect(parseProposedEdit(MED, metformin)).toMatchObject({ kind: 'medication', doseValue: null, doseUnit: null });
    expect(medicationDoseAsk(MED, metformin)).toBeNull();
    expect(medicationDoseAsk('propose_field_edit', input('glp1', 'semaglutide_injection', 250, 'g'))).toBeNull();
    expect(medicationDoseAsk(MED, input('statin', 'aspirin', 250, 'g'))).toBeNull(); // the answer misfit asks instead
  });

  it('control: 0.25 mg offers the increase in every reader', () => {
    expect(readers(parse('glp1', 'semaglutide_injection', 0.25, 'mg')))
      .toEqual({ escalation: 'increase', summary: 'Semaglutide injection 0.25 mg', sheet: { kind: 'listed', mg: 0.25 } });
  });
});

describe('US-67 AC10: a chat dose with no unit is asked about only above the drug\'s highest listed dose', () => {
  it.each([
    ['glp1', 'semaglutide_injection', 250], // "250 of Ozempic"
    ['glp1', 'Ozempic', 250],
    ['glp1', 'semaglutide_injection', 2.5],
    ['statin', 'atorvastatin', 81],
    ['sglt2i', 'empagliflozin', 26],
  ] as Array<[string, string, number]>)('%s %s %s with no unit: nothing is saved and the chat asks the person', (key, drug, dose) => {
    expect(parseProposedEdit(MED, input(key, drug, dose))).toBeNull();
    expect(medicationDoseAsk(MED, input(key, drug, dose))).toBe(DOSE_UNIT_ASK);
    expect(round(input(key, drug, dose))).toEqual({ ask: DOSE_UNIT_ASK, saved: [] });
  });

  it.each([
    ['statin', 'atorvastatin', 20], // "atorvastatin 20"
    ['statin', 'atorvastatin', 80], // the highest listed dose
    ['glp1', 'semaglutide_injection', 2.4],
    ['glp1', 'semaglutide_injection', 0.1], // below the lowest: no floor without a unit
    ['glp1', 'liraglutide', 250], // no listed doses: saved as stated
    ['glp1', 'other', 250],
  ] as Array<[string, string, number]>)('%s %s %s with no unit is saved as stated and nothing asks', (key, drug, dose) => {
    const edit = parse(key, drug, dose);
    expect([edit.doseValue, edit.doseUnit]).toEqual([dose, null]);
    expect(medicationDoseAsk(MED, input(key, drug, dose))).toBeNull();
    expect(round(input(key, drug, dose))).toEqual({ ask: null, saved: [edit] });
  });

  it('control: 250 mg of semaglutide states its unit, so it is kept as stated', () => {
    expect([parse('glp1', 'semaglutide_injection', 250, 'mg').doseValue, medicationDoseAsk(MED, input('glp1', 'semaglutide_injection', 250, 'mg'))]).toEqual([250, null]);
  });
});

describe('US-67 AC2b, unchanged on purpose', () => {
  it.each([
    ['ezetimibe', 'ezetimibe', 10000],
    ['ezetimibe', 'yes', 10000],
    ['bempedoic_acid', 'bempedoic_acid', 180000],
  ] as Array<[string, string, number]>)('%s %s %s mcg (no dose in the three dose tables) keeps asking', (key, drug, dose) => {
    expect(medicationDoseAsk(MED, input(key, drug, dose, 'mcg'))).toBe(DOSE_UNIT_ASK);
    expect(round(input(key, drug, dose, 'mcg'))).toEqual({ ask: DOSE_UNIT_ASK, saved: [] });
  });

  it.each([
    ['glp1', 'semaglutide_injection', 0.25, 'mg daily'], // a weekly injection: the suffix is dropped, the number kept
    ['glp1', 'tirzepatide', 5, 'mg/day'],
    ['statin', 'atorvastatin', 20, 'mg/week'],
    ['statin', 'rosuvastatin', 10, 'mg daily'],
    ['sglt2i', 'empagliflozin', 10, 'mg weekly'],
    ['ezetimibe', 'ezetimibe', 10, 'mg/day'],
  ] as Array<[string, string, number, string]>)('%s %s %s %s saves as that many mg for every medicine', (key, drug, dose, unit) => {
    const edit = parse(key, drug, dose, unit);
    expect([edit.doseValue, edit.doseUnit]).toEqual([dose, 'mg']);
    expect(medicationDoseAsk(MED, input(key, drug, dose, unit))).toBeNull();
  });
});
