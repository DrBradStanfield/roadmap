import { expect, it } from 'vitest';
import { ctx, read, sample } from './medication-provider.fixtures';
import { medicationOffers } from './medication-offers';

const offers = (name: string, patch = {}) => medicationOffers(read(sample(name, patch)), ctx);
const drugs = (name: string, patch = {}) => offers(name, patch).flatMap((o) => o.drugs);
const both = ['semaglutide_injection', 'semaglutide_oral'];
const approved: [string, string[], string[]][] = [
  ['statin', ['atorvastatin'], ['atorvastatin', 'Lipitor']],
  ['statin', ['pitavastatin'], ['pitavastatin', 'Livalo', 'Zypitamag']],
  ['statin', ['pravastatin'], ['pravastatin', 'Pravachol']],
  ['statin', ['rosuvastatin'], ['rosuvastatin', 'Crestor', 'Ezallor Sprinkle']],
  ['statin', ['simvastatin'], ['simvastatin', 'Zocor', 'FloLipid']],
  ['ezetimibe', ['ezetimibe'], ['ezetimibe', 'Zetia']],
  ['bempedoic_acid', ['bempedoic_acid'], ['bempedoic acid', 'Nexletol']],
  ['bempedoic_acid', ['bempedoic_acid_ezetimibe'], ['Nexlizet', 'ezetimibe + bempedoic acid']],
  ['pcsk9i', ['yes'], ['evolocumab', 'Repatha', 'alirocumab', 'Praluent', 'inclisiran', 'Leqvio']],
  ['glp1', ['tirzepatide'], ['tirzepatide', 'Mounjaro', 'Zepbound']],
  ['glp1', both, ['semaglutide']],
  ['glp1', [both[0]], ['Ozempic', 'Wegovy', 'semaglutide pen', 'semaglutide injection', 'semaglutide subcutaneous']],
  ['glp1', [both[1]], ['Rybelsus', 'semaglutide oral', 'semaglutide tablet']],
  ['glp1', ['dulaglutide'], ['dulaglutide', 'Trulicity']],
  ['sglt2i', ['empagliflozin'], ['empagliflozin', 'Jardiance']],
  ['sglt2i', ['dapagliflozin'], ['dapagliflozin', 'Farxiga']],
  ['sglt2i', ['canagliflozin'], ['canagliflozin', 'Invokana']],
];
it('maps each approved generic and brand to the sheet class and choice', () => {
  for (const [key, expected, names] of approved) for (const name of names) {
    expect(offers(name).map((o) => [o.key, o.drugs])).toEqual([[key, expected]]);
  }
});
it('consumes combinations and coalesces agreeing brand and generic hits', () => {
  for (const name of ['Vytorin', 'simvastatin 20 mg / ezetimibe', 'Vytorin ezetimibe simvastatin']) {
    expect(drugs(name)).toEqual(['ezetimibe', 'simvastatin']);
  }
  expect(drugs('Nexlizet bempedoic acid ezetimibe')).toEqual(['bempedoic_acid_ezetimibe']);
  expect(drugs('Lipitor atorvastatin')).toEqual(['atorvastatin']);
  for (const name of ['empagliflozin', 'canagliflozin', 'dapagliflozin']) expect(drugs('metformin + ' + name)).toEqual([name]);
});
it('requires Unicode non-letter edges and rejects absent, conflicting or unapproved combinations', () => {
  for (const s of ['ATORVASTATIN 20', '(AtOrVaStAtIn)', '2atorvastatin20']) expect(drugs(s)).toEqual(['atorvastatin']);
  for (const s of ['éatorvastatin', 'xatorvastatin', 'atorvastatins', 'atorvastatin字', 'metformin', 'yes', 'other', '',
    'Lipitor Crestor', 'Lipitor + unknown', 'Nexlizet + simvastatin', 'metformin + atorvastatin']) expect(drugs(s)).toEqual([]);
  expect(drugs('', { medicationCodeableConcept: { coding: [{ code: 'Lipitor' }] } })).toEqual([]);
});
it('uses explicit routes and asks about missing or conflicting forms', () => {
  const route = (text: string) => ({ dosageInstruction: [{ route: { text } }] });
  expect(drugs('Semaglutide', route('oral'))).toEqual([both[1]]);
  expect(drugs('Semaglutide', route('subcutaneous'))).toEqual([both[0]]);
  expect(drugs('Ozempic', route('oral'))).toEqual(both);
  expect(drugs('Rybelsus Wegovy')).toEqual(both);
  expect(drugs('Semaglutide 7 mg')).toEqual(both);
});
it('requires an active non-negated order and refuses every exclusion word', () => {
  for (const word of 'no not never avoid hold held stop stopped discontinue discontinued allergy allergies allergic intolerant'.split(' ')) {
    expect(drugs('Lipitor (' + word.toUpperCase() + ')')).toEqual([]);
  }
  for (const patch of [{ status: 'not-taken' }, { doNotPerform: true }, { intent: 'proposal' }, { intent: 'plan' },
    { intent: undefined }, { intent: 'unknown' }, { status: 'on-hold' }, { status: 'stopped' }]) expect(offers('Lipitor', patch)).toEqual([]);
  for (const row of [sample('Lipitor', {}, 'MedicationStatement'), sample('Lipitor', {}, 'MedicationDispense'),
    sample('Lipitor', { wasNotTaken: true }, 'MedicationStatement', '1.0.2')]) expect(medicationOffers(read(row), ctx)).toEqual([]);
  expect(medicationOffers(read(sample('Lipitor', {}, 'MedicationOrder', '1.0.2')), ctx)).toHaveLength(1);
});
const examples: [string, string, [string, number | null][]][] = [
  ['Bempedoic acid 180 mg + ezetimibe 10 mg tablet', 'One daily', [['bempedoic_acid_ezetimibe', null]]],
  ['Ezetimibe 10 mg + simvastatin 20 mg tablet', 'One daily', [['ezetimibe', null], ['simvastatin', null]]],
  ['Empagliflozin 5 mg + metformin 500 mg tablet', 'One daily', [['empagliflozin', null]]],
  ['Ozempic semaglutide 2 mg/3 mL injection pen', 'Weekly', [[both[0], null]]],
  ['Wegovy semaglutide 2.4 mg/0.75 mL injection pen', 'Weekly', [[both[0], null]]],
  ['Semaglutide 1 mg/dose subcutaneous pen', 'Weekly', [[both[0], null]]],
  ['Semaglutide 7 mg tablet', 'One daily', [[both[1], null]]],
  ['Atorvastatin 20 mg tablet', '2 tablets daily', [['atorvastatin', null]]],
  ['Rosuvastatin 10 mg tablet', 'Half a tablet daily', [['rosuvastatin', null]]],
  ['Evolocumab 140 mg/mL pen', '', [['yes', null]]],
  ['Atorvastatin 20 MG Oral Tablet', '', [['atorvastatin', 20]]],
  ['Lipitor', '', [['atorvastatin', null]]],
  ['Atorvastatin 15 mg tablet', 'One daily', [['atorvastatin', null]]],
];
it.each(examples)('implements dose example %# without pre-confirmation', (name, text, expected) => {
  const result = offers(name, text ? { dosageInstruction: [{ text }] } : {});
  expect(result.map((o) => [o.drugs[0], o.dose])).toEqual(expected);
});
it('never rounds, totals or resolves ambiguous directions into a dose', () => {
  for (const s of ['10-20 mg', '20 mg vial', '20 mg/5 mL', '20.000000000000001 mg', '20 mg pen']) expect(offers('Lipitor ' + s)[0].dose).toBeNull();
  for (const text of ['twice daily', 'every other day', 'as directed']) {
    expect(offers('Lipitor 20 mg tablet', { dosageInstruction: [{ text }] })[0]).toMatchObject({ dose: null, information: ['Tablet strength 20 mg'] });
  }
  const structured = (value: number) => ({ dosageInstruction: [{ text: 'One daily', doseAndRate: [{ doseQuantity: { value, unit: 'tablet' } }] }] });
  expect(offers('Lipitor 20 mg tablet', structured(2))[0].dose).toBeNull();
  expect(offers('Lipitor 20 mg tablet', structured(1))[0].dose).toBe(20);
  expect(offers('Zetia 10 mg')[0]).toMatchObject({ dose: 10, label: 'Strength from your record: confirm your dose' });
});

it('withholds conflicting display names and unknown additional components', () => {
  expect(drugs('', { medicationCodeableConcept: { text: 'Lipitor', coding: [{ display: 'Crestor' }] } })).toEqual([]);
  expect(drugs('Vytorin + unknown')).toEqual([]);
  expect(drugs('Lipitor 20 mg/tablet')).toEqual(['atorvastatin']);
  expect(offers('Lipitor 20 mg/tablet')[0].dose).toBeNull();
});

it.each(['amlodipine-atorvastatin 5-20 mg oral tablet', 'empagliflozin-linagliptin-metformin 10-5-1000 mg tablet',
  'simvastatin-niacin', 'niacin, simvastatin', 'amlodipine - atorvastatin 5-20 mg oral tablet', 'simvastatin \u2013 niacin', 'amlodipine\u2014atorvastatin', 'e\u0301atorvastatin', 'Lipitor\u0301'])('rejects partial match %s', (name) => {
  expect(drugs(name)).toEqual([]);
});
it('preserves approved hyphen pairs and form modifiers', () => {
  expect(drugs('ezetimibe-simvastatin')).toEqual(['ezetimibe', 'simvastatin']);
  expect(drugs('bempedoic acid-ezetimibe')).toEqual(['bempedoic_acid_ezetimibe']);
  expect(drugs('empagliflozin-metformin')).toEqual(['empagliflozin']);
  for (const form of ['extended-release', 'delayed-release', 'film-coated']) {
    expect(drugs('Lipitor 20 mg ' + form + ' tablet')).toEqual(['atorvastatin']);
  }
});
it.each([['Ozempic', 'Rybelsus'], ['Rybelsus', 'Ozempic'], ['Wegovy', 'tablet'], ['Ozempic', 'oral']])(
  'asks for both forms when %s conflicts with coding %s', (text, display) => {
    expect(drugs(text, { medicationCodeableConcept: { text, coding: [{ display }] } })).toEqual(both);
  });
it.each(['half tablet', 'twice daily', '2 tablets', 'every other day', 'weekly'])('withholds strength for embedded %s', (words) => {
  expect(offers('Lipitor 20 mg ' + words)[0].dose).toBeNull();
});

it.each(['-', '\u2010', '\u2011', '\u2212', '&'])('US-78 AC22 splits ingredients on %s', separator => {
  expect(drugs('Lipitor' + separator + 'aspirin')).toEqual([]);
  expect(drugs('ezetimibe' + separator + 'simvastatin')).toEqual(['ezetimibe', 'simvastatin']);
});

it('US-78 AC22 keeps a single brand with or without a form modifier', () => {
  expect(drugs('Lipitor')).toEqual(['atorvastatin']);
  expect(drugs('Lipitor film-coated tablet')).toEqual(['atorvastatin']);
});

it.each([
  'Atorvastatin 20 mg film‑coated tablet',
  'Lipitor 20 mg extended‐release tablet',
  'Lipitor 20 mg delayed−release tablet',
])('US-78 AC22 keeps the single ingredient and dose in %s', name => {
  expect(offers(name)).toMatchObject([{ drugs: ['atorvastatin'], dose: 20 }]);
});

it('US-78 AC11 withholds only the dose when a coding strength disagrees', () => {
  const text = 'Lipitor 20 mg';
  for (const [display, dose] of [['atorvastatin 40 MG Oral Tablet', null], ['atorvastatin 20.0 MG', 20], ['atorvastatin', 20]] as const) {
    expect(offers(text, { medicationCodeableConcept: { text, coding: [{ display }] } }))
      .toMatchObject([{ drugs: ['atorvastatin'], dose }]);
  }
});
