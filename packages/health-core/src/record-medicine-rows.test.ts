/**
 * The record profile's medicine rows and sheet (Brad 2026-12-09, US-77): every sheet answer maps onto the rows the
 * record already holds (no schema change), those rows read back as the same answer, existing rows round-trip, and a
 * "taking, dose not sure" row opens in the full plan without a made-up dose.
 */
import { describe, expect, it } from 'vitest';
import { computePlan } from './plan';
import { baseRecord } from './record-plan.fixtures';
import { recordMedicineRows, recordMedicineWrite, type MedicineAnswer } from './record-medicine-rows';
import { saveRecordMedication } from './record-writes';
import { upsertMedication } from './state-edits';
import type { RoadmapFile } from './roadmap-file';

const NOW = '2026-12-09T09:00:00.000Z';
const row = (drugName: string, doseValue: number | null = null) => ({ drugName, doseValue, doseUnit: doseValue == null ? null : 'mg' });

describe('the medicine sheet writes the rows the record already holds (table)', () => {
  const cases: Array<[MedicineAnswer, ReturnType<typeof row> | null]> = [
    [{ key: 'statin', status: 'notTaking', drug: null, dose: null }, row('none')],
    [{ key: 'statin', status: 'notTolerated', drug: null, dose: null }, row('not_tolerated')],
    [{ key: 'statin', status: 'taking', drug: 'rosuvastatin', dose: 5 }, row('rosuvastatin', 5)],
    [{ key: 'statin', status: 'taking', drug: 'rosuvastatin', dose: 7.5 }, row('rosuvastatin', 7.5)],
    [{ key: 'statin', status: 'taking', drug: 'rosuvastatin', dose: null }, row('rosuvastatin')],
    [{ key: 'statin', status: 'taking', drug: 'aspirin', dose: 5 }, null],
    [{ key: 'statin', status: 'taking', drug: 'rosuvastatin', dose: -1 }, null],
    [{ key: 'ezetimibe', status: 'notTaking', drug: null, dose: null }, row('no')],
    [{ key: 'ezetimibe', status: 'taking', drug: null, dose: 10 }, row('ezetimibe', 10)],
    [{ key: 'ezetimibe', status: 'taking', drug: null, dose: null }, row('ezetimibe')],
    [{ key: 'ezetimibe', status: 'taking', drug: null, dose: 20 }, null],
    [{ key: 'ezetimibe', status: 'notTolerated', drug: null, dose: null }, row('not_tolerated')],
    [{ key: 'pcsk9i', status: 'taking', drug: null, dose: null }, row('yes')],
    [{ key: 'pcsk9i', status: 'notTaking', drug: null, dose: null }, row('no')],
    [{ key: 'pcsk9i', status: 'taking', drug: null, dose: 140 }, null],
    [{ key: 'bempedoic_acid', status: 'taking', drug: 'bempedoic_acid_ezetimibe', dose: 180 }, row('bempedoic_acid_ezetimibe', 180)],
    [{ key: 'bempedoic_acid', status: 'notTaking', drug: null, dose: null }, row('none')],
    [{ key: 'glp1', status: 'taking', drug: 'semaglutide_injection', dose: 1 }, row('semaglutide_injection', 1)],
    [{ key: 'glp1', status: 'notTolerated', drug: null, dose: null }, row('not_tolerated')],
    // US-77 AC24 (Brad 2026-12-12): "Not taking" on a weight medicine is the decided "No" ('no'), as the web's picker saves it.
    [{ key: 'glp1', status: 'notTaking', drug: null, dose: null }, row('no')],
    [{ key: 'sglt2i', status: 'notTaking', drug: null, dose: null }, row('no')],
    [{ key: 'sglt2i', status: 'taking', drug: 'empagliflozin', dose: null }, row('empagliflozin')],
    [{ key: 'metformin', status: 'taking', drug: null, dose: 500 }, null],
  ];
  it.each(cases)('%o', (answer, expected) => {
    const save = recordMedicineWrite(answer);
    expect(save && { drugName: save.drugName, doseValue: save.doseValue, doseUnit: save.doseUnit }).toEqual(expected);
  });
});

describe('the rows read back what the record holds', () => {
  const write = (file: RoadmapFile, answer: MedicineAnswer) => saveRecordMedication(file, recordMedicineWrite(answer)!, NOW).file;

  it('an empty record reads "Add" on every class, the same six for everyone', () => {
    const rows = recordMedicineRows(baseRecord().medications);
    expect(rows.map((r) => [r.key, r.label, r.status, r.summary])).toEqual([
      ['statin', 'Statin', null, null], ['ezetimibe', 'Ezetimibe', null, null], ['pcsk9i', 'PCSK9 inhibitor', null, null],
      ['bempedoic_acid', 'Bempedoic acid', null, null], ['glp1', 'GLP-1', null, null], ['sglt2i', 'SGLT2 inhibitor', null, null],
    ]);
  });

  it('each answer reads back as its summary', () => {
    let file = baseRecord();
    file = write(file, { key: 'statin', status: 'taking', drug: 'rosuvastatin', dose: 5 });
    file = write(file, { key: 'ezetimibe', status: 'taking', drug: null, dose: 10 });
    file = write(file, { key: 'pcsk9i', status: 'notTolerated', drug: null, dose: null });
    file = write(file, { key: 'glp1', status: 'taking', drug: 'semaglutide_injection', dose: null });
    const by = Object.fromEntries(recordMedicineRows(file.medications).map((r) => [r.key, [r.status, r.summary]]));
    expect(by).toMatchObject({
      statin: ['taking', 'Rosuvastatin 5 mg'], ezetimibe: ['taking', '10 mg'], pcsk9i: ['notTolerated', 'Not tolerated'],
      bempedoic_acid: [null, null], glp1: ['taking', 'Semaglutide injection'], sglt2i: [null, null],
    });
  });

  it('existing rows round-trip: a held not_tolerated, a legacy not_yet and a metformin row are kept as stored', () => {
    let file = upsertMedication(baseRecord(), { medicationKey: 'statin', drugName: 'not_tolerated', doseValue: null, doseUnit: null }, NOW).file;
    file = upsertMedication(file, { medicationKey: 'pcsk9i', drugName: 'not_yet', doseValue: null, doseUnit: null }, NOW).file;
    file = upsertMedication(file, { medicationKey: 'metformin', drugName: 'ir_500', doseValue: null, doseUnit: null }, NOW).file;
    const rows = Object.fromEntries(recordMedicineRows(file.medications).map((r) => [r.key, r.summary]));
    expect(rows).toMatchObject({ statin: 'Not tolerated', pcsk9i: null });
    const after = write(file, { key: 'glp1', status: 'taking', drug: 'tirzepatide', dose: 5 });
    expect(after.medications.filter((m) => m.medicationKey !== 'glp1')).toEqual(file.medications);
  });

  it('US-77 AC24: a weight medicine stored as \'none\' (written before) or \'no\' reads "Not taking", and saving it writes \'no\'', () => {
    for (const stored of ['none', 'no']) {
      let file = upsertMedication(baseRecord(), { medicationKey: 'glp1', drugName: stored, doseValue: null, doseUnit: null }, NOW).file;
      file = upsertMedication(file, { medicationKey: 'sglt2i', drugName: stored, doseValue: null, doseUnit: null }, NOW).file;
      const rows = recordMedicineRows(file.medications).filter((r) => r.key === 'glp1' || r.key === 'sglt2i');
      expect(rows.map((r) => [r.key, r.status, r.summary])).toEqual([['glp1', 'notTaking', 'Not taking'], ['sglt2i', 'notTaking', 'Not taking']]);
      const saved = write(file, { key: 'glp1', status: 'notTaking', drug: null, dose: null });
      expect(saved.medications.find((m) => m.medicationKey === 'glp1')?.drugName).toBe('no');
    }
  });
});

describe('a "taking, dose not sure" row opens in the full plan, which invents no dose (the web reads the same file)', () => {
  it.each(['statin', 'ezetimibe', 'bempedoic_acid', 'glp1', 'sglt2i', 'pcsk9i'])('%s', (key) => {
    const drug = { statin: 'rosuvastatin', bempedoic_acid: 'bempedoic_acid', glp1: 'tirzepatide', sglt2i: 'empagliflozin' }[key] ?? null;
    const save = recordMedicineWrite({ key, status: 'taking', drug, dose: null })!;
    const file = saveRecordMedication(baseRecord(), save, NOW).file;
    expect(() => computePlan(file, new Date(NOW))).not.toThrow();
    expect(file.medications.find((m) => m.medicationKey === key)).toMatchObject({ doseValue: null, doseUnit: null });
  });
});
