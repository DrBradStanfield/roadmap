// US-67 AC9: a saved medicine dose in a microgram unit reads as mg, the number
// divided by 1000, when that is a plausible dose of the drug (not below a tenth of
// its lowest listed dose, the chat's own rule); otherwise it reads as no dose, and
// the row shows the number and unit as saved. Reading never writes the record.
import { describe, expect, it } from 'vitest';
import { savedDoseMg } from './chat-edit-dose';
import { createEmptyFile, type FileMedication, type RoadmapFile } from './roadmap-file';
import { derivePlanInputs } from './plan-inputs';
import { lipidCascade, weightCascade } from './medication-cascades';
import { recordMedicineRows } from './record-medicine-rows';
import { sheetStart } from './record-medicine-sheet';
import { chatContextOf } from './chat-payload';
import { formsOf } from './record-forms';

const NOW = '2026-12-21T08:00:00.000Z';
const med = (medicationKey: string, drugName: string, doseValue: number | null, doseUnit: string | null): FileMedication =>
  ({ id: `m-${medicationKey}`, medicationKey, drugName, doseValue, doseUnit, updatedAt: NOW, lamport: 1 } as FileMedication);
const fileWith = (...medications: FileMedication[]): RoadmapFile =>
  ({ ...createEmptyFile({ deviceId: 'web', now: NOW }), medications });
const row = (file: RoadmapFile, key: string) => recordMedicineRows(file.medications).find((r) => r.key === key)!;

describe('US-67 AC9: the mg number every reader takes from a saved dose', () => {
  it.each([
    ['glp1', 'semaglutide_injection', 250, 'mcg', 0.25],
    ['glp1', 'semaglutide_injection', 250, ' µg ', 0.25],
    ['glp1', 'semaglutide_injection', 250, 'Micrograms', 0.25],
    ['glp1', 'semaglutide_injection', 25, 'ug', 0.025], // a tenth of the lowest listed 0.25 mg: still plausible
    ['statin', 'atorvastatin', 20000, 'mcg', 20],
    ['glp1', 'semaglutide_injection', 24, 'mcg', null], // below a tenth of the lowest listed dose
    ['statin', 'atorvastatin', 20, 'mcg', null],
    ['glp1', 'liraglutide', 1200, 'mcg', null], // no listed dose: unknown
    ['ezetimibe', 'ezetimibe', 10000, 'mcg', null],
    ['statin', 'atorvastatin', 20, 'mg', 20],
    ['statin', 'atorvastatin', 20, 'MG', 20],
    ['glp1', 'semaglutide_injection', 0.25, 'mg/week', 0.25],
    ['statin', 'atorvastatin', 20, null, 20], // no unit: read as saved
    ['statin', 'atorvastatin', 20, 'units', 20], // any other unit: read as saved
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
  it('semaglutide 250 mcg reads as 0.25 mg: plan inputs, the plan step, the row, its sheet, the record form and the chat', () => {
    const file = fileWith(med('glp1', 'semaglutide_injection', 250, 'mcg'));
    const meds = derivePlanInputs(file).medications;
    expect(meds.glp1).toEqual({ drug: 'semaglutide_injection', dose: 0.25 });
    expect(weightCascade(meds).escalation).toBe('increase');
    const shown = row(file, 'glp1');
    expect(shown).toMatchObject({ summary: 'Semaglutide injection 0.25 mg', dose: 0.25 });
    expect(shown.doseUnit).toBeUndefined();
    expect(sheetStart(shown).dose).toEqual({ kind: 'listed', mg: 0.25 });
    const glp1Dose = formsOf(file, NOW).medications.flatMap((s) => s.groups).flatMap((g) => g.fields).find((f) => 'key' in f && f.key === 'glp1_dose');
    expect(glp1Dose).toMatchObject({ value: '0.25' });
    const sent = chatContextOf({}, 'si', file.medications as never, [], []).medications;
    expect(sent).toEqual([{ medicationKey: 'glp1', drugName: 'semaglutide_injection', doseValue: 0.25 }]);
  });

  it('atorvastatin 20 mcg reads as no dose: the plan asks for the dose, the row shows 20 mcg as saved', () => {
    const file = fileWith(med('statin', 'atorvastatin', 20, 'mcg'), med('ezetimibe', 'yes', null, null));
    const meds = derivePlanInputs(file).medications;
    expect(meds.statin).toEqual({ drug: 'atorvastatin', dose: null });
    const lipid = lipidCascade(meds);
    expect(lipid.escalation).toBe(null);
    expect(lipid.suggest).toContain('statin-dose');
    const shown = row(file, 'statin');
    expect(shown).toMatchObject({ status: 'taking', summary: 'Atorvastatin 20 mcg', dose: null });
    expect(sheetStart(shown).dose).toEqual({ kind: 'notSure' });
    const sent = chatContextOf({}, 'si', file.medications as never, [], []).medications;
    expect(sent.find((m) => m.medicationKey === 'statin')).toEqual({ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: null });
  });

  it('control: atorvastatin 20 mg reads as 20 mg everywhere', () => {
    const file = fileWith(med('statin', 'atorvastatin', 20, 'mg'));
    expect(derivePlanInputs(file).medications.statin).toEqual({ drug: 'atorvastatin', dose: 20 });
    expect(row(file, 'statin')).toMatchObject({ summary: 'Atorvastatin 20 mg', dose: 20 });
  });

  it('reading never writes: the record is the same bytes before and after every reader', () => {
    const file = fileWith(med('glp1', 'semaglutide_injection', 250, 'mcg'), med('statin', 'atorvastatin', 20, 'mcg'));
    const before = JSON.stringify(file);
    derivePlanInputs(file);
    recordMedicineRows(file.medications);
    formsOf(file, NOW);
    chatContextOf({}, 'si', file.medications as never, [], []);
    expect(JSON.stringify(file)).toBe(before);
  });
});
