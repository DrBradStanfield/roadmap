// US-67 AC2b: a chat medication dose stated in micrograms is saved in mg, the
// unit the plan, the medicine row and its sheet read every dose in, when the mg
// is a plausible dose of that medicine (the rule this change chose: not below a
// tenth of its lowest listed dose). mg with a per-day suffix saves as mg, and
// with a per-week suffix too, except for a medicine kept per day. Any other unit,
// or micrograms of a drug with no listed doses, saves nothing: the chat is told
// to ask the person.
import { describe, expect, it } from 'vitest';
import { medicationDoseAsk, parseProposedEdit, parseProposedEdits, PROPOSE_MEDICATION_EDIT_TOOL } from './chat-edits';
import { DOSE_UNIT_ASK, NOT_DAILY_ASK, TOTAL_ASK } from './chat-edit-dose';
import { roadmapToolResults } from './run-roadmap';
import { medicationsToInputs, rawDose } from './mappings';
import { weightCascade } from './medication-cascades';
import { recordMedicineRows } from './record-medicine-rows';
import { sheetStart } from './record-medicine-sheet';
import { BEMPEDOIC_ACID_OPTIONS, GLP1_DRUGS, METFORMIN_OPTIONS, SGLT2I_DRUGS, STATIN_DRUGS } from './types';
import { isTakingDrug } from './history-change';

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
    ...['mcg/week', 'mcg/day', 'mcg weekly', 'microgramme', 'microgrammes', 'mcgs', 'g', 'units', 'mg twice a week', 'mg every 2 weeks', 'mg every other week', 'ml']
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
    ['statin', 'rosuvastatin', 10, 'mg daily'],
    ['sglt2i', 'empagliflozin', 10, 'mg/day'],
    ['ezetimibe', 'ezetimibe', 10, 'mg/day'],
  ] as Array<[string, string, number, string]>)('%s %s %s %s: a per-day suffix saves as that many mg for every medicine', (key, drug, dose, unit) => {
    const edit = parse(key, drug, dose, unit);
    expect([edit.doseValue, edit.doseUnit]).toEqual([dose, 'mg']);
    expect(medicationDoseAsk(MED, input(key, drug, dose, unit))).toBeNull();
  });
});

describe('US-67 AC2b (2026-12-27): a dose for less than every day of a medicine kept per day', () => {
  const taken = (options: ReadonlyArray<{ value: string }>) => options.map((o) => o.value).filter(isTakingDrug);
  const WEEKLY = ['tirzepatide', 'semaglutide_injection', 'dulaglutide'];
  const DAILY: Array<[string, string, number]> = [
    ...Object.entries(STATIN_DRUGS).map(([drug, d]): [string, string, number] => ['statin', drug, d.doses[0] ?? 20]),
    ...Object.entries(SGLT2I_DRUGS).map(([drug, d]): [string, string, number] => ['sglt2i', drug, d.doses[0]]),
    ...Object.entries(GLP1_DRUGS).filter(([drug]) => !WEEKLY.includes(drug)).map(([drug, d]): [string, string, number] => ['glp1', drug, d.doses[0]]),
    ...taken(BEMPEDOIC_ACID_OPTIONS).map((drug): [string, string, number] => ['bempedoic_acid', drug, 180]),
    ...taken(METFORMIN_OPTIONS).map((drug): [string, string, number] => ['metformin', drug, 500]),
    ['ezetimibe', 'ezetimibe', 10], ['ezetimibe', 'yes', 10], ['statin', 'fluvastatin', 40], ['statin', 'Crestor', 5], ['glp1', 'Rybelsus', 7],
    ...['liraglutide', 'Victoza', 'Saxenda', 'Byetta', 'lixisenatide', 'orforglipron'].map((drug): [string, string, number] => ['glp1', drug, 1]),
  ];
  const asks = (raw: object, ask = NOT_DAILY_ASK) => {
    expect(parseProposedEdit(MED, raw)).toBeNull();
    expect(round(raw as ReturnType<typeof input>)).toEqual({ ask, saved: [] });
  };

  it.each(DAILY)('%s %s %s: a weekly unit saves nothing and the chat asks; a daily one saves', (key, drug, dose) => {
    for (const unit of ['mg/week', 'mg weekly', ' MG / Week ']) asks(input(key, drug, dose, unit));
    for (const unit of ['mg', 'mg/day', 'mg daily']) expect(round(input(key, drug, dose, unit))).toMatchObject({ ask: null, saved: [{ medicationKey: key }] });
  });

  it.each([
    'weekly', 'once weekly', 'mg once weekly', 'mg per week', 'mg a week', 'mg every 7 days', 'mg fortnightly', 'mg monthly', 'mg twice a week', 'every other day',
    'mg/wk', 'mg every Sunday', 'mg alternate days', 'mg every other day', 'mg once every week',
    'mg every second day', 'mg every third day', 'mg every 2nd day', 'mg every 3rd day', 'mg alternating', 'mg qod', 'mg eod', 'mg Mon/Wed/Fri',
    'mg q2d', 'mg q48h', 'mg every 48 hours', 'mg 2x/week', 'mg biweekly', 'mg qw', 'mg PRN', 'mg as needed', 'mg MWF', 'mg weekends', 'mg Sun & Thu', 'mg Mon/Sun',
    'mg 3 of 7 days', 'mg day on day off', 'mg cycled', 'mg daily except Sunday', 'mg not daily', 'mg every other night', 'mg every 2 day', 'mg twice', 'mg täglich',
  ])('rosuvastatin 5 "%s" asks, with the number in its own field or in the drug name', (unit) => {
    asks(input('statin', 'rosuvastatin', 5, unit));
    asks({ medicationKey: 'statin', drugName: 'Rosuvastatin 5mg', doseUnit: unit });
  });

  it.each([
    ...Object.entries(GLP1_DRUGS).filter(([drug]) => WEEKLY.includes(drug)).flatMap(([drug, d]) => d.doses.map((dose): [string, string, number] => ['glp1', drug, dose])),
    ['glp1', 'Bydureon', 2], ['glp1', 'exenatide', 2], ['glp1', 'retatrutide', 4], ['glp1', 'other', 5], ['pcsk9i', 'yes', 140],
  ] as Array<[string, string, number]>)('%s %s %s mg weekly saves as that many mg and nothing asks', (key, drug, dose) => {
    for (const unit of ['mg/week', 'mg weekly']) {
      expect(round(input(key, drug, dose, unit))).toMatchObject({ ask: null, saved: [{ medicationKey: key, doseValue: dose, doseUnit: 'mg' }] });
    }
  });

  it.each(['mg once a week', 'mg per week', 'mg every week', 'mg/wk'])('"%s" of a weekly injection saves like "mg weekly"; a daily medicine still gets the every-day question', (unit) => {
    for (const drug of [...WEEKLY, 'exenatide']) {
      expect(round(input('glp1', drug, 2, unit))).toEqual(round(input('glp1', drug, 2, 'mg weekly')));
      expect(round(input('glp1', drug, 2, unit))).toMatchObject({ ask: null, saved: [{ doseValue: 2, doseUnit: 'mg' }] });
    }
    for (const [key, drug, dose] of DAILY) asks(input(key, drug, dose, unit));
    asks(input('pcsk9i', 'yes', 140, unit), DOSE_UNIT_ASK); // not given weekly
  });

  it.each(['mg twice a week', 'mg every 2 weeks', 'mg every other week', 'mg 2x/wk'])('"%s" of a weekly injection still asks', (unit) => {
    for (const drug of WEEKLY) asks(input('glp1', drug, 2, unit), DOSE_UNIT_ASK);
  });

  it('a name with its dose keeps a weekly injection and a two-weekly one, and an answer that is not "taking" never asks', () => {
    expect(round({ medicationKey: 'glp1', drugName: 'Ozempic 0.5mg', doseUnit: 'mg per week' } as never)).toMatchObject({ ask: null, saved: [{ doseValue: 0.5, doseUnit: 'mg' }] });
    expect(round({ medicationKey: 'pcsk9i', drugName: 'Repatha 140mg', doseUnit: 'mg every 2 weeks' } as never)).toMatchObject({ ask: null, saved: [{ doseValue: 140, doseUnit: 'mg' }] });
    expect(round(input('statin', 'not_tolerated', 5, 'mg weekly'))).toMatchObject({ ask: null, saved: [{ drugName: 'not_tolerated' }] });
    expect(round(input('metformin', 'not_tolerated', 500, 'mg weekly'))).toMatchObject({ ask: null, saved: [{ drugName: 'not_tolerated' }] });
  });

  it.each([
    'mg per day', 'mg a day', 'mg once a day', 'mg once daily', 'mg nightly', 'mg every morning', 'mg every evening', 'mg every day', 'mg each day', 'mg qd', 'mg q.d.', 'mg od',
    'mg 1x/day', 'mg every 24 hours', 'mg q24h', 'mg at bedtime', 'mg in the morning', 'mg Mon to Sun', 'mg 7 days a week', 'MG (daily)', 'mg everyday', 'mg every-day', 'mg/d',
  ])('rosuvastatin 5 "%s" is once a day: it saves 5 mg and nothing asks; metformin saves too', (unit) => {
    const { ask, saved } = round(input('statin', 'rosuvastatin', 5, unit));
    expect([ask, saved.map((e) => e.kind === 'medication' && [e.doseValue, e.doseUnit?.toLowerCase()])]).toEqual([null, [[5, 'mg']]]);
    expect(round({ medicationKey: 'metformin', drugName: 'ir_500', doseUnit: unit } as never)).toMatchObject({ ask: null, saved: [{ drugName: 'ir_500' }] });
  });

  it.each(['mg twice daily', 'mg 2x/day', 'mg 2x/d', 'mg bid', 'mg b.i.d.', 'mg tid', 'mg q12h', 'mg twice everyday', 'mg three times daily', 'mg two times a day', 'mg every 12 hours'])(
    '"Rosuvastatin 5mg" in the name with "%s": ask for the total, as with the number in its own field', (doseUnit) => {
      asks({ medicationKey: 'statin', drugName: 'Rosuvastatin 5mg', doseUnit }, TOTAL_ASK);
      asks(input('statin', 'rosuvastatin', 5, doseUnit), TOTAL_ASK);
    });

  it.each(['mg', 'MG', 'mg.', 'mcg', 'units', '', 'daily', 'mg daily', 'mg/d', 'mg everyday', 'mg once a day', 'mg every 24 hours'])(
    '"Rosuvastatin 5mg" in the name with "%s" saves 5 mg and nothing asks', (doseUnit) => {
      expect(round({ medicationKey: 'statin', drugName: 'Rosuvastatin 5mg', doseUnit } as never)).toMatchObject({ ask: null, saved: [{ doseValue: 5, doseUnit: 'mg' }] });
    });

  it('"milli grams" and "micro grams", with a space, are plain units: they save, and a less-often wording still asks', () => {
    for (const unit of ['milli grams', 'milli gram', 'milli grams daily']) {
      const { ask, saved } = round(input('statin', 'rosuvastatin', 5, unit));
      expect({ ask, saved }).toMatchObject({ ask: null, saved: [{ doseValue: 5 }] });
    }
    for (const unit of ['micro grams', 'micro gram', 'micro grams daily']) {
      expect(round(input('statin', 'rosuvastatin', 5000, unit))).toMatchObject({ ask: null, saved: [{ doseValue: 5, doseUnit: 'mg' }] });
      asks(input('statin', 'rosuvastatin', 5, unit), DOSE_UNIT_ASK);
    }
    for (const unit of ['milli grams weekly', 'micro grams weekly', 'milli grams every other day', 'micro grams every other day', 'milli grams qod', 'milli  grams']) {
      asks(input('statin', 'rosuvastatin', 5000, unit));
      asks({ medicationKey: 'statin', drugName: 'Rosuvastatin 5mg', doseUnit: unit });
    }
    asks(input('statin', 'rosuvastatin', 5, 'milli grams twice daily'), TOTAL_ASK);
  });

  it.each(['mg three times daily', 'mg two times a day'])('metformin 500 "%s" never saves without a question', (doseUnit) => {
    asks(input('metformin', 'ir_500', 500, doseUnit), TOTAL_ASK);
    asks({ medicationKey: 'metformin', drugName: 'ir_500', doseUnit }, TOTAL_ASK);
  });

  it('micrograms a day convert as plain micrograms do', () => {
    for (const unit of ['mcg', 'mcg daily', 'mcg/day', 'µg/day']) {
      expect(round(input('statin', 'rosuvastatin', 5000, unit))).toMatchObject({ ask: null, saved: [{ doseValue: 5, doseUnit: 'mg' }] });
      asks(input('statin', 'rosuvastatin', 5, unit), DOSE_UNIT_ASK);
    }
  });

  it.each(['mg twice daily', 'mg 2x/day', 'mg bid', 'mg b.i.d.', 'mg tds', 'mg by mouth twice daily'])('US-67 AC2b: "%s" needs a confirmed total', doseUnit => {
    expect(TOTAL_ASK).toMatch(/ask.*total.*never calculate/i);
    asks(input('statin', 'rosuvastatin', 5, doseUnit), TOTAL_ASK);
    asks({ medicationKey: 'metformin', drugName: 'ir_500', doseUnit }, TOTAL_ASK);
  });

  it.each(['g', 'units'])('rosuvastatin 5 "%s" is not called less than daily: the general answer asks; metformin saves', (unit) => {
    asks(input('statin', 'rosuvastatin', 5, unit), DOSE_UNIT_ASK);
    expect(round({ medicationKey: 'metformin', drugName: 'ir_500', doseUnit: unit } as never)).toMatchObject({ ask: null, saved: [{ drugName: 'ir_500' }] });
  });

  it('with no number there is no dose to mistake: the medicine saves without one', () => {
    const raw = { medicationKey: 'statin', drugName: 'rosuvastatin', doseUnit: 'mg weekly' };
    expect(round(raw as never)).toMatchObject({ ask: null, saved: [{ drugName: 'rosuvastatin', doseValue: null }] });
  });

  it('a metformin answer names a daily dose, so it asks with no number too', () => {
    for (const doseUnit of ['mg weekly', 'mg/wk', 'mg every other day']) asks({ medicationKey: 'metformin', drugName: 'ir_500', doseUnit });
  });

  it('a unit too long for an edit asks for a weekly injection too, and never ends in silence', () => {
    asks(input('glp1', 'tirzepatide', 5, 'mg once every week'), DOSE_UNIT_ASK);
    asks({ medicationKey: 'statin', drugName: 'rosuvastatin', doseUnit: 'mg every other day' });
    expect(round(input('glp1', 'tirzepatide', 5, 'mg'))).toMatchObject({ ask: null, saved: [{ doseValue: 5, doseUnit: 'mg' }] });
  });

  it('the words the model gets forbid saving that dose as a daily one, or working one out', () => {
    expect(NOT_DAILY_ASK).toContain('do not propose it and do not work out a daily dose');
    expect(NOT_DAILY_ASK).toContain('unless they have already answered that question');
    expect(NOT_DAILY_ASK).toContain('say that it stays there with its old dose');
    expect(NOT_DAILY_ASK).toContain('If they do not, ask nothing more');
    expect(NOT_DAILY_ASK).toContain('If they do, propose the dose they take each day, in mg');
    expect(NOT_DAILY_ASK).toContain('Do not say how often they should take it');
  });

  it('that answer never says to propose the dose again in mg; the other one does, and says nothing about every day', () => {
    expect(NOT_DAILY_ASK).not.toContain('propose it again');
    expect(NOT_DAILY_ASK).not.toContain('micrograms');
    expect(DOSE_UNIT_ASK).toContain('Ask the user for the dose in mg, then propose it again with that dose and unit mg.');
    expect(DOSE_UNIT_ASK).toContain('say that it stays there with its old dose');
    expect(DOSE_UNIT_ASK).toContain('injected weekly or less often, propose the dose of one injection');
    expect(DOSE_UNIT_ASK).not.toContain('every day');
  });
});

describe('US-67 AC2b (2026-12-27): a blank unit counts as no unit', () => {
  it.each(['', ' ', '  \t'])('unit "%s"', (blank) => {
    for (const [key, drug, dose] of [['statin', 'atorvastatin', 20], ['glp1', 'semaglutide_injection', 0.25], ['ezetimibe', 'yes', 10]] as Array<[string, string, number]>) {
      expect(round(input(key, drug, dose, blank))).toEqual(round(input(key, drug, dose)));
      expect(round(input(key, drug, dose, blank))).toMatchObject({ ask: null, saved: [{ doseValue: dose, doseUnit: null }] });
    }
    expect(round(input('glp1', 'semaglutide_injection', 250, blank))).toEqual({ ask: DOSE_UNIT_ASK, saved: [] }); // AC10
  });
});
