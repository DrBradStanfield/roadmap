/**
 * US-77 (the record's medicines, Brad 2026-12-09) and AC19 (where the engine's words show): the medicine sheet's
 * rules as one table. Each row names a class, what the sheet holds, and the layout, the medicine the dose belongs to,
 * whether a dose is needed and the answer Save sends; `written` says recordMedicineWrite takes that answer. A pin of
 * the iPhone's sheet (MedicationsSection.swift); a later PR replays the table in Swift.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { medicineSheet, type SheetAnswers, type WordsPlace } from './record-medicine-sheet';
import { recordMedicineRows, recordMedicineWrite, type MedicineAnswer } from './record-medicine-rows';

interface Case {
  name: string; key: string; held: SheetAnswers;
  layout: { medicine: boolean; dose: boolean; words: WordsPlace }; choice: string | null; needsDose: boolean;
  answer: MedicineAnswer | null; written: boolean;
}
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/medicine-sheet-cases.json'), 'utf8'));
const rows = recordMedicineRows([]);
const rowOf = (key: string) => rows.find((r) => r.key === key)!;

describe('the medicine sheet table (US-77, AC19)', () => {
  it('names each row once and covers every class and status', () => {
    expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
    expect([...new Set(cases.map((c) => c.key))].sort()).toEqual(rows.map((r) => r.key).sort());
    expect([...new Set(cases.map((c) => c.held.status))].sort()).toEqual(['notTaking', 'notTolerated', 'taking']);
  });

  it.each(cases)('$name', ({ key, held, layout, choice, needsDose, answer }) => {
    const sheet = medicineSheet(rowOf(key), held);
    expect({ layout: sheet.layout, choice: sheet.choice?.value ?? null, needsDose: sheet.needsDose, answer: sheet.answer })
      .toEqual({ layout, choice, needsDose, answer });
  });

  it.each(cases.filter((c) => c.answer))('recordMedicineWrite takes the answer built: $name', ({ answer, written }) => {
    const write = recordMedicineWrite(answer!);
    expect(write !== null).toBe(written);
    if (write) expect(write).toMatchObject({ medicationKey: answer!.key, doseValue: answer!.dose });
  });

  it('only the over-10000 mg typed dose is built and then refused', () => {
    expect(cases.filter((c) => c.answer && !c.written).map((c) => c.name)).toEqual(['statin: a typed dose above 10000 mg is built, and the write refuses it']);
  });
});
