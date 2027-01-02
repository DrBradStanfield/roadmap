// US-67 AC9: a saved medicine dose in a microgram unit reads as mg, the number
// divided by 1000, when that is a plausible dose of the drug (not below a tenth of
// its lowest listed dose, the chat's own rule); otherwise it reads as no dose, and
// the row shows the number and unit as saved. Reading never writes the record.
import { describe, expect, it } from 'vitest';
import { savedDoseMg, sentDose } from './chat-edit-dose';
import { GLP1_DRUGS, SGLT2I_DRUGS, STATIN_DRUGS } from './types';
import { createEmptyFile, createMeasurement, type FileMedication, type RoadmapFile } from './roadmap-file';
import { computePlan } from './plan';
import { lipidCascade, weightCascade } from './medication-cascades';
import { recordMedicineRows, recordMedicineWrite } from './record-medicine-rows';
import { sheetStart } from './record-medicine-sheet';
import { chatContextOf } from './chat-payload';
import { buildChatContextJson, buildRecordChatContextJson } from './chat-context';
import { formsOf } from './record-forms';
import { assembleRecordScreen, prepareRecordScreen } from './record-screen';
import { projectRecordDraft, type RecordDraft } from './record-draft';
import { buildRecordScreen } from './record-screen';
import { buildVisitReport, visitExtras } from './visit-report';
import { saveRecordMedication } from './record-writes';

const NOW = '2026-12-21T08:00:00.000Z';
const med = (medicationKey: string, drugName: string, doseValue: number | null, doseUnit: string | null): FileMedication =>
  ({ id: `m-${medicationKey}`, medicationKey, drugName, doseValue, doseUnit, updatedAt: NOW, lamport: 1 } as FileMedication);
/** A record the full plan reads: an adult man with a weight, so the GLP-1 steps show. */
const fileWith = (...medications: FileMedication[]): RoadmapFile => ({
  ...createEmptyFile({ deviceId: 'web', now: NOW }), medications,
  profile: { sex: 'male', heightCm: 175, birthYear: 1970, birthMonth: 1, updatedAt: NOW, lamport: 1 } as RoadmapFile['profile'],
  measurements: [createMeasurement({ id: 'w1', metricType: 'weight', value: 110, recordedAt: NOW, createdAt: NOW })],
});
/** The full plan (CLI, connector, chat's plan): its medicine inputs and its suggestion ids. */
const planOf = (file: RoadmapFile) => {
  const plan = computePlan(file, new Date(NOW));
  return { medications: plan.medications, ids: [...JSON.stringify(plan).matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]) };
};
const row = (file: RoadmapFile, key: string) => recordMedicineRows(file.medications).find((r) => r.key === key)!;

describe('US-67 AC9: the mg number every reader takes from a saved dose', () => {
  // Plan doses on origin/main (3bb402b8e) beside AC9, injection then statin.
  it.each([
    // wording                 main → now (injection)   main → now (statin)
    ['mg',                          1, 1,                  20, 20],
    ['milligram',                   1, 1,                  20, 20],
    ['milligrams',                  1, 1,                  20, 20],
    ['mgs',                         1, 1,                null, 20],
    ['mg daily',                    1, 1,                  20, 20],
    ['mg weekly',                   1, 1,                null, null],
    ['mg once per week',            1, 1,                null, null],
    ['mg every 7 days',             1, 1,                null, null],
    ['mg every Monday',             1, 1,                null, null],
    ['mg weekly injection',         1, 1,                null, null],
    ['mg injection',                1, 1,                null, null],
    ['mg sc weekly',                1, 1,                null, null],
    ['mg subcutaneous',             1, 1,                null, null],
    ['milligrams per week',         1, 1,                null, null],
    ['milligram every Friday',      1, 1,                null, null],
    ['mgs once weekly',             1, 1,                null, null],
    ['',                            1, 1,                  20, 20],
    ['daily',                       1, 1,                  20, 20],
    ['once daily',                  1, 1,                  20, 20],
    ['weekly',                      1, 1,                null, null],
    ['mg/mL',                       1, null,             null, null],
    ['mg/0.5 mL',                   1, null,             null, null],
    ['mg per mL',                   1, null,             null, null],
    ['mcg every Monday',            1, null,             null, null],
    ['IU',                          1, null,               20, null],
    ['tablets',                     1, null,               20, null],
    ['units',                       1, null,               20, null],
    ['private words',               1, null,             null, null],
    ['mg private words',            1, null,             null, null],
  ] as const)('%s (injection %s → %s, statin %s → %s)', (unit, _mainInjection, injection, _mainStatin, statin) => {
    const file = fileWith(med('glp1', 'semaglutide_injection', 1, unit), med('statin', 'atorvastatin', 20, unit));
    const payload = chatContextOf({}, 'si', file.medications as never, [], []);
    for (const meds of [planOf(file).medications, JSON.parse(buildRecordChatContextJson(payload)!).medications])
      expect(meds).toMatchObject({ glp1: { dose: injection }, statin: { dose: statin } });
  });

  it.each(['mg', 'mcg'])('US-67 AC9: %s stops at 64 characters before trimming', unit => {
    const read = (length: number) => savedDoseMg(med('glp1', 'semaglutide_injection', 250, unit.padEnd(length)));
    expect(read(64)).toBe(unit === 'mg' ? 250 : 0.25);
    expect(read(65)).toBeNull();
  });

  it.each([
    ['glp1', 'semaglutide_injection', 250, 'mcg', 0.25],
    ['glp1', 'semaglutide_injection', 250, ' µg ', 0.25],
    ['glp1', 'semaglutide_injection', 250, 'Micrograms', 0.25],
    ['glp1', 'semaglutide_injection', 25, 'ug', 0.025], // a tenth of the lowest listed 0.25 mg: still plausible
    ['statin', 'atorvastatin', 20000, 'mcg', 20],
    ['glp1', 'semaglutide_injection', 24, 'mcg', null], // below a tenth of the lowest listed dose
    ['statin', 'atorvastatin', 20, 'mcg', null],
    ['glp1', 'liraglutide', 1200, 'mcg', null], // no listed dose: unknown
    // Micrograms with words for every day read as micrograms, as "mg daily" reads as mg.
    ...['mcg daily', 'MCG Daily', 'mcg/day', '\u00b5g daily', '\u03bcg/day', 'ug nightly', 'micrograms per day', 'microgram, once a day', 'micro grams daily', '(mcg) daily',
      'mcg every morning', '\u00b5 g', 'mcgs', 'microgrammes'].map((unit) => ['statin', 'atorvastatin', 20000, unit, 20] as [string, string, number, string, number]),
    ['sglt2i', 'empagliflozin', 10000, 'mcg daily', 10],
    ['statin', 'atorvastatin', 20, 'mcg daily', null], // below a tenth of the lowest listed dose
    // Once a week, for an injection.
    ...['mcg weekly', 'mcg/week', 'MCG once weekly', '\u00b5g per week', 'mcg/wk'].map((unit) => ['glp1', 'semaglutide_injection', 250, unit, 0.25] as [string, string, number, string, number]),
    ['pcsk9i', 'yes', 140, 'mcg weekly', 140],
    ['glp1', 'semaglutide_injection', 0.25, `mcg${' '.repeat(64)}weekly`, null], // over 64 characters: not a known wording
    ['glp1', 'semaglutide_injection', 0.25, 'mg every 2 weeks', 0.25], // US-06 AC42
    ...['mg daily', 'mg weekly'].map((unit) => ['statin', 'atorvastatin', 20, unit, 20] as [string, string, number, string, number]),
    ['ezetimibe', 'ezetimibe', 10000, 'mcg', 10000], // a class with no dose table keeps its dose as saved
    ['pcsk9i', 'pcsk9i', 140, 'mcg', 140],
    ['statin', 'atorvastatin', 20, 'mg', 20],
    ['statin', 'atorvastatin', 20, 'MG', 20],
    ['glp1', 'semaglutide_injection', 0.25, 'mg/week', 0.25],
    ['glp1', 'semaglutide_injection', 0.25, 'mg once weekly', 0.25],
    ['statin', 'atorvastatin', 20, null, 20], // no unit: read as saved
    ['statin', 'atorvastatin', 20, 'units', null],
    ['statin', 'atorvastatin', null, 'mcg', null],
    ['statin', 'atorvastatin', null, null, null],
  ] as Array<[string, string, number | null, string | null, number | null]>)('%s %s %s %s reads as %s', (key, drug, value, unit, mg) => {
    expect(savedDoseMg({ medicationKey: key, drugName: drug, doseValue: value, doseUnit: unit })).toBe(mg);
  });

  it('a row with no unit field reads its number as saved', () => {
    expect(savedDoseMg({ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20 })).toBe(20);
  });
});

describe('US-67 AC9: through each reader', () => {
  it.each([
    ['glp1', 'semaglutide_injection', 0.25, 'mg once weekly', 'Semaglutide injection 0.25 mg once weekly'],
    ['glp1', 'semaglutide_injection', 0.25, '  ', 'Semaglutide injection 0.25 mg'],
    ['statin', 'atorvastatin', 10, '  ', 'Atorvastatin 10 mg'],
    ['ezetimibe', 'ezetimibe', 10, '  ', '10 mg'],
  ])('%s %s %s with the unit "%s" reads and opens in mg', (key, drug, value, unit, summary) => {
    const shown = row(fileWith(med(key, drug, value, unit)), key);
    expect(shown).toMatchObject({ summary, dose: value });
    expect(shown.doseUnit).toBeUndefined();
    expect(sheetStart(shown).dose).toEqual({ kind: 'listed', mg: value });
  });

  it('semaglutide 250 mcg reads as 0.25 mg: plan inputs, the plan step, the row, its sheet, the record form and the chat', () => {
    const file = fileWith(med('glp1', 'semaglutide_injection', 250, 'mcg'));
    const { medications: meds, ids } = planOf(file);
    expect(meds.glp1).toEqual({ drug: 'semaglutide_injection', dose: 0.25 });
    expect(weightCascade(meds).escalation).toBe('increase');
    expect(ids).toContain('weight-med-glp1-increase');
    const shown = row(file, 'glp1');
    expect(shown).toMatchObject({ summary: 'Semaglutide injection 0.25 mg', dose: 0.25 });
    expect(shown.doseUnit).toBeUndefined();
    expect(sheetStart(shown).dose).toEqual({ kind: 'listed', mg: 0.25 });
    const glp1Dose = formsOf(file, NOW).medications.flatMap((s) => s.groups).flatMap((g) => g.fields).find((f) => 'key' in f && f.key === 'glp1_dose');
    expect(glp1Dose).toMatchObject({ value: '0.25' });
    const sent = chatContextOf({}, 'si', file.medications as never, [], []).medications;
    expect(sent).toEqual([{ medicationKey: 'glp1', drugName: 'semaglutide_injection', doseValue: 0.25 }]);
  });

  it.each([
    ['statin', 'atorvastatin', 20000, 'mcg daily', 20, 'Atorvastatin', undefined, undefined],
    ['statin', 'atorvastatin', 20000, '\u00b5g/day', 20, 'Atorvastatin', undefined, undefined],
    ['glp1', 'semaglutide_injection', 250, 'mcg weekly', 0.25, 'Semaglutide injection', '250 mcg weekly', '0.25 mg weekly'],
    ['glp1', 'semaglutide_injection', 250, 'mcg/wk', 0.25, 'Semaglutide injection', '250 mcg/wk', '0.25 mg/wk'],
  ] as const)('%s %s %s "%s" reads as %s mg in the plan, the record form and both chats; My health prints the saved words', (key, drug, value, unit, mg, name, planWords, chatWords) => {
    const file = fileWith(med(key, drug, value, unit));
    const reads = (medications: unknown, words?: string) => expect(medications).toEqual({ [key]: { drug, dose: mg }, ...(words && { dosesAsSaved: { [key]: words } }) });
    reads(planOf(file).medications, planWords);
    const payload = chatContextOf({}, 'si', file.medications as never, [], []);
    for (const json of [buildChatContextJson(payload), buildRecordChatContextJson(payload)]) reads(JSON.parse(json!).medications, chatWords);
    const box = formsOf(file, NOW).medications.flatMap((s) => s.groups).flatMap((g) => g.fields).find((f) => 'key' in f && f.key === `${key}_dose`);
    expect(box).toMatchObject({ value: String(mg) });
    expect(row(file, key)).toMatchObject({ summary: `${name} ${value} ${unit}`, dose: value, doseUnit: unit });
    expect(sheetStart(row(file, key)).dose).toBeNull();
  });

  it.each([
    ['statin', 'atorvastatin', 5000, 'mcg weekly'], ['statin', 'atorvastatin', 20000, 'mcg twice daily'], ['glp1', 'semaglutide_injection', 250, 'mcg twice daily'],
    ['glp1', 'other', 2000, 'mcg weekly'], ['glp1', 'semaglutide_injection', 1, 'mcg weekly'], // not a usual dose in micrograms
  ] as const)('%s %s %s "%s" has no known dose in the plan and both chats, which get its saved words', (key, drug, value, unit) => {
    const file = fileWith(med(key, drug, value, unit));
    const payload = chatContextOf({}, 'si', file.medications as never, [], []);
    for (const medications of [planOf(file).medications, ...[buildChatContextJson(payload), buildRecordChatContextJson(payload)].map((json) => JSON.parse(json!).medications)])
      expect(medications).toEqual({ [key]: { drug, dose: null }, dosesAsSaved: { [key]: `${value} ${unit}` } });
  });

  const chatsOf = (file: RoadmapFile) => {
    const payload = chatContextOf({}, 'si', file.medications as never, [], []);
    return [buildChatContextJson(payload), buildRecordChatContextJson(payload)].map((json) => JSON.parse(json!).medications);
  };

  it('the number of a microgram dose with a known wording is never the dose in mg, in either chat, for any drug with a dose table', () => {
    for (const [key, drugs] of Object.entries({ statin: STATIN_DRUGS, glp1: GLP1_DRUGS, sglt2i: SGLT2I_DRUGS })) for (const [drug, { doses }] of Object.entries(drugs)) if (doses.length)
      for (const unit of ['mcg', 'mcg daily', 'mcg weekly', `mcg${' '.repeat(45)}daily`, `mcg${' '.repeat(45)}weekly`]) for (const value of [0.5, 1, 20, 250, 900])
        for (const medications of chatsOf(fileWith(med(key, drug, value, unit)))) expect([null, value / 1000], `${drug} ${value} ${unit}`).toContain(medications[key].dose);
  });

  it.each(['mcg every Monday', 'mcg every 7 days', 'grams', 'g', 'IU', 'mL', 'private words'])(
    'US-67 AC9: %s keeps the injection and asks for its dose', unit => {
      const drug = 'semaglutide_injection';
      const file = fileWith(med('glp1', drug, 250, unit));
      const before = JSON.stringify(file);
      const plan = planOf(file);
      const payload = chatContextOf({ heightCm: 175, sex: 'male', birthYear: 1970, birthMonth: 1, weightKg: 110 }, 'si', file.medications as never, [], []);
      const chat = JSON.parse(buildChatContextJson(payload, undefined, { now: new Date(NOW) })!);
      for (const meds of [plan.medications, chat.medications, JSON.parse(buildRecordChatContextJson(payload)!).medications])
        expect(meds.glp1).toEqual({ drug, dose: null });
      for (const ids of [plan.ids, chat.currentSuggestions.map((s: { id: string }) => s.id)])
        expect(ids.filter((id: string) => id.startsWith('weight-med-glp1'))).toEqual(['weight-med-glp1-dose']);
      if (unit.startsWith('mcg')) expect(chat.medications.dosesAsSaved.glp1).toBe(`250 ${unit}`);
      if (unit === 'private words') expect(JSON.stringify(payload)).not.toContain(unit);
      expect(row(file, 'glp1')).toMatchObject({ status: 'taking', summary: `Semaglutide injection 250 ${unit}` });
      expect(sheetStart(row(file, 'glp1')).dose).toBeNull();
      expect(JSON.stringify(file)).toBe(before);
    });

  it.each(['mg twice daily', 'mcg twice daily'])('US-67 AC9: the form keeps the number for %s while the plan has no dose', unit => {
    const file = fileWith(med('statin', 'atorvastatin', 20, unit));
    const box = formsOf(file, NOW).medications.flatMap(s => s.groups).flatMap(g => g.fields).find(f => 'key' in f && f.key === 'statin_dose');
    expect(box).toMatchObject({ value: '20' });
    expect(planOf(file).medications.statin).toEqual({ drug: 'atorvastatin', dose: null });
  });

  it.each(['IU', 'grams', 'g daily'])('US-67 AC9: a statin in %s has no dose step', unit => {
    const file = fileWith(med('statin', 'atorvastatin', 20, unit), med('ezetimibe', 'yes', null, null));
    for (const meds of [planOf(file).medications, ...chatsOf(file)]) {
      expect(meds.statin).toEqual({ drug: 'atorvastatin', dose: null });
      expect(lipidCascade(meds).suggest).toContain('statin-dose');
    }
  });

  it('semaglutide injection 1 "mcg weekly": the chat gets the weight cards of get_plan', () => {
    const file = fileWith(med('glp1', 'semaglutide_injection', 1, 'mcg weekly'));
    const payload = chatContextOf({ heightCm: 175, sex: 'male', birthYear: 1970, birthMonth: 1, weightKg: 110 }, 'si', file.medications as never, [], []);
    const ids = JSON.parse(buildChatContextJson(payload, undefined, { now: new Date(NOW) })!).currentSuggestions.map((s: { id: string }) => s.id);
    expect(ids).toContain('weight-med-glp1-dose');
    expect(ids).not.toContain('weight-med-glp1-increase');
    expect(planOf(file).ids).toContain('weight-med-glp1-dose');
  });

  it('a microgram unit of 41 to 64 characters keeps words beside its dose in both chats', () => {
    const long = (end: string) => `mcg${' '.repeat(45)}${end}`;
    for (const [key, drug, value, unit, dose, words] of [
      ['glp1', 'semaglutide_injection', 250, long('weekly'), 0.25, '0.25 mg weekly'],
      ['glp1', 'semaglutide_injection', 1, long('weekly'), null, '1 (unit not listed)'],
      ['statin', 'atorvastatin', 20000, long('daily'), null, '20000 (unit not listed)'],
    ] as const) {
      const file = fileWith(med(key, drug, value, unit));
      expect(planOf(file).medications).toEqual({ [key]: { drug, dose }, dosesAsSaved: { [key]: `${value} (unit not listed)` } });
      for (const medications of chatsOf(file)) expect(medications).toEqual({ [key]: { drug, dose }, dosesAsSaved: { [key]: words } });
    }
  });

  it('atorvastatin 20 mcg reads as no dose: the plan asks for the dose, the row shows 20 mcg as saved', () => {
    const file = fileWith(med('statin', 'atorvastatin', 20, 'mcg'), med('ezetimibe', 'yes', null, null));
    const meds = planOf(file).medications;
    expect(meds.statin).toEqual({ drug: 'atorvastatin', dose: null });
    const lipid = lipidCascade(meds);
    expect(lipid.escalation).toBe(null);
    expect(lipid.suggest).toContain('statin-dose');
    const shown = row(file, 'statin');
    expect(shown).toMatchObject({ status: 'taking', summary: 'Atorvastatin 20 mcg', dose: null });
    expect(sheetStart(shown).dose).toBeNull(); // US-79 AC29a: any pick is a change
    const sent = chatContextOf({}, 'si', file.medications as never, [], []).medications;
    expect(sent.find((m) => m.medicationKey === 'statin')).toEqual({ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: null });
  });

  it('US-79 AC29a: atorvastatin 10 mL shows its own unit in the row, and an empty dose in the sheet', () => {
    const shown = row(fileWith(med('statin', 'atorvastatin', 10, 'mL')), 'statin');
    expect(shown).toMatchObject({ summary: 'Atorvastatin 10 mL', dose: 10, doseUnit: 'mL' });
    expect(sheetStart(shown).dose).toBeNull();
  });

  const printed = (key: string, drug: string, value: number, unit: string | null) => {
    const file = fileWith(med(key, drug, value, unit));
    const screen = buildRecordScreen(file, NOW, {}, { documentShelf: () => [], idOf: (s) => s.kind });
    const lines = buildVisitReport(screen, visitExtras(file, new Date(NOW))).sections.flatMap((s) => s.blocks ?? []).flatMap((b) => b.lines);
    const shown = screen.myData.medicines.find((r) => r.key === key)!;
    return { row: shown.summary, pdf: lines.flatMap((l) => (typeof l === 'object' && l.label === shown.label ? [l.parts.at(-1)] : [])), dose: shown.dose, sheet: sheetStart(shown).dose };
  };

  it.each([
    ['statin', 'rosuvastatin', 5, 'Rosuvastatin'], ['sglt2i', 'empagliflozin', 10, 'Empagliflozin'], ['glp1', 'tirzepatide', 5, 'Tirzepatide'],
  ])('US-67 AC9: a saved %s %s %s keeps "weekly" on My health and in the visit PDF; its dose and its sheet stay as they were', (key, drug, value, name) => {
    for (const unit of ['mg weekly', 'mg/week', 'mg once weekly', 'MG Weekly', ' mg weekly ']) {
      const words = `${name} ${value} ${unit.trim()}`;
      expect(printed(key, drug, value, unit)).toEqual({ row: words, pdf: [words], dose: value, sheet: { kind: 'listed', mg: value } });
    }
  });

  it.each(['mg', 'MG', 'milligrams', 'mg daily', 'mg/day', '', null])('US-67 AC9: a saved rosuvastatin 5 "%s" still prints 5 mg', (unit) => {
    expect(printed('statin', 'rosuvastatin', 5, unit)).toMatchObject({ row: 'Rosuvastatin 5 mg', pdf: ['Rosuvastatin 5 mg'] });
  });

  it.each(['mg/wk', 'mg once a week', 'mg per week', 'mg every week'])('US-67 AC2b: a saved "%s" keeps its words on My health, in the medicine sheet and in the visit PDF', (unit) => {
    for (const [key, drug, name] of [['statin', 'rosuvastatin', 'Rosuvastatin'], ['glp1', 'tirzepatide', 'Tirzepatide']]) {
      const file = fileWith(med(key, drug, 5, unit));
      const screen = buildRecordScreen(file, NOW, {}, { documentShelf: () => [], idOf: (s) => s.kind });
      const shown = screen.myData.medicines.find((r) => r.key === key)!;
      expect(shown).toMatchObject({ summary: `${name} 5 ${unit}`, doseUnit: unit });
      expect(sheetStart(shown).dose).toBeNull(); // not opened as a listed 5 mg
      expect(JSON.stringify(buildVisitReport(screen, visitExtras(file, new Date(NOW))).sections)).toContain(`"Taking","${name} 5 ${unit}"`);
    }
  });

  it('semaglutide 24 mcg reads as no dose: the full plan asks for the dose', () => {
    expect(planOf(fileWith(med('glp1', 'semaglutide_injection', 24, 'mcg'))).ids).toContain('weight-med-glp1-dose');
  });

  it('control: atorvastatin 20 mg reads as 20 mg everywhere', () => {
    const file = fileWith(med('statin', 'atorvastatin', 20, 'mg'));
    expect(planOf(file).medications.statin).toEqual({ drug: 'atorvastatin', dose: 20 });
    expect(row(file, 'statin')).toMatchObject({ summary: 'Atorvastatin 20 mg', dose: 20 });
  });

  it('reading never writes: the record is the same bytes before and after every reader', () => {
    const file = fileWith(med('glp1', 'semaglutide_injection', 250, 'mcg'), med('statin', 'atorvastatin', 20, 'mcg'));
    const before = JSON.stringify(file);
    computePlan(file, new Date(NOW));
    recordMedicineRows(file.medications);
    formsOf(file, NOW);
    chatContextOf({}, 'si', file.medications as never, [], []);
    expect(JSON.stringify(file)).toBe(before);
  });
});

describe('US-67 AC9: a person saving a microgram row again in mg', () => {
  const resave = (key: 'statin' | 'glp1', drug: string, mcg: number, mg: number) => {
    const file = fileWith(med(key, drug, mcg, 'mcg'), med(`${key}_escalation`, 'not_tolerated', null, null));
    const next = saveRecordMedication(file, recordMedicineWrite({ key, status: 'taking', drug, dose: mg })!, NOW).file;
    const row = (k: string) => next.medications.find((m) => m.medicationKey === k);
    return { dose: [row(key)?.doseValue, row(key)?.doseUnit], escalation: row(`${key}_escalation`)?.drugName };
  };
  it('semaglutide 250 mcg saved as 0.25 mg: written in mg, and the dose-increase answer starts again', () => {
    expect(resave('glp1', 'semaglutide_injection', 250, 0.25)).toEqual({ dose: [0.25, 'mg'], escalation: 'not_yet' });
  });
  it('atorvastatin 20 mcg saved as 20 mg: written in mg; the number is the same, so the answer stays', () => {
    expect(resave('statin', 'atorvastatin', 20, 20)).toEqual({ dose: [20, 'mg'], escalation: 'not_tolerated' });
  });
});

describe('US-67 AC9: a class with no dose table keeps its saved dose as a taking flag', () => {
  it('ezetimibe and a PCSK9 inhibitor saved in micrograms read as taken, through the chat context and the server builders', () => {
    const file = fileWith(med('ezetimibe', 'ezetimibe', 10000, 'mcg'), med('pcsk9i', 'pcsk9i', 140, 'mcg'));
    const payload = chatContextOf({}, 'si', file.medications as never, [], []);
    expect(payload.medications).toEqual([
      { medicationKey: 'ezetimibe', drugName: 'ezetimibe', doseValue: 10000 },
      { medicationKey: 'pcsk9i', drugName: 'pcsk9i', doseValue: 140 },
    ]);
    for (const json of [buildChatContextJson(payload), buildRecordChatContextJson(payload)]) {
      expect(JSON.parse(json!).medications).toMatchObject({ ezetimibe: 'yes', pcsk9i: 'yes' });
    }
    expect(planOf(file).medications).toMatchObject({ ezetimibe: 'yes', pcsk9i: 'yes' });
  });
});

describe('US-67 AC9: the record screen\'s draft path reads a saved microgram dose in mg', () => {
  const screen = (file: RoadmapFile, draft: RecordDraft | undefined) => {
    const options = { idOf: (subject: unknown) => JSON.stringify(subject), documentShelf: () => [] };
    const prepared = prepareRecordScreen(file, NOW, {}, options);
    const { myData } = assembleRecordScreen(prepared, draft && prepared.project(projectRecordDraft, draft), options);
    const box = myData.medications.flatMap((s) => s.groups).flatMap((g) => g.fields).find((f) => 'key' in f && f.key === 'glp1_dose');
    return { box, row: myData.medicines.find((m) => m.key === 'glp1') };
  };
  const file = fileWith(med('glp1', 'semaglutide_injection', 250, 'mcg'));

  it.each([
    ['a draft that holds the medicines (record-draft.ts)', { medications: file.medications }],
    ['a draft of other answers', { inputs: { weightKg: 100 } }],
    ['no draft', undefined],
  ] as Array<[string, RecordDraft | undefined]>)('%s: the form box reads 0.25 and agrees with the medicine row', (_, draft) => {
    const { box, row } = screen(file, draft);
    expect(box).toMatchObject({ value: '0.25' });
    expect(row).toMatchObject({ dose: 0.25, summary: 'Semaglutide injection 0.25 mg' });
  });
});

it('sends "weekly" with the number, so the chat never reads it as a daily dose (US-67 AC9, AC11)', () => {
  const row = { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20 };
  expect(sentDose({ ...row, doseUnit: 'weekly' })).toEqual({ doseValue: 20, doseUnit: 'weekly' });
  expect(sentDose({ ...row, doseUnit: 'daily' })).toEqual({ doseValue: 20 });
});
