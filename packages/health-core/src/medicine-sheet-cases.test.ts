/**
 * US-77 (the record's medicines, Brad 2026-12-09) and AC19 (where the engine's words show): the medicine sheet's
 * rules as one table. Each row names a class, what the sheet holds, and the layout, the medicine the dose belongs to,
 * whether a dose is needed and the answer Save sends; `written` says recordMedicineWrite takes that answer. `openings`
 * pin what the sheet opens on for what the record holds, and `medicineChanges` pin a new medicine picked. Every held
 * listed dose is one the phone can reach: a strength of the medicine it belongs to. A pin of the iPhone's sheet
 * (MedicationsSection.swift); a later PR replays the table in Swift.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { medicineSheet, sheetPickMedicine, sheetStart, type SheetAnswers, type WordsPlace } from './record-medicine-sheet';
import { recordMedicineRows, recordMedicineWrite, type MedicineAnswer, type MedicineRow } from './record-medicine-rows';

interface Case {
  name: string; key: string; held: SheetAnswers;
  layout: { medicine: boolean; dose: boolean; words: WordsPlace }; choice: string | null; needsDose: boolean;
  answer: MedicineAnswer | null; written: boolean;
}
interface Opening { name: string; key: string; record: Pick<MedicineRow, 'status' | 'drug' | 'dose'>; held: SheetAnswers; answer: MedicineAnswer | null; written: boolean }
interface Change { name: string; key: string; held: SheetAnswers; drug: string; next: SheetAnswers }
const { cases, openings, medicineChanges }: { cases: Case[]; openings: Opening[]; medicineChanges: Change[] } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/medicine-sheet-cases.json'), 'utf8'));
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

  it.each(openings)('opens: $name', ({ key, record, held, answer, written }) => {
    const row = { ...rowOf(key), ...record };
    expect(sheetStart(row)).toEqual(held);
    const built = medicineSheet(row, held).answer;
    expect(built).toEqual(answer);
    if (built) expect(recordMedicineWrite(built) !== null).toBe(written);
  });

  it.each(medicineChanges)('a new medicine: $name', ({ key, held, drug, next }) => {
    expect(sheetPickMedicine(rowOf(key), held, drug)).toEqual(next);
  });

  it('holds no state the phone cannot reach: each listed dose is a strength of its medicine', () => {
    const held = [...cases.map((c) => [c.key, c.held] as const), ...openings.map((o) => [o.key, o.held] as const),
      ...medicineChanges.flatMap((c) => [[c.key, c.held] as const, [c.key, c.next] as const])];
    const unreachable = held.filter(([key, h]) => {
      if (h.dose?.kind !== 'listed') return false;
      const row = rowOf(key);
      const choice = row.choices.length === 1 ? row.choices[0] : row.choices.find((c) => c.value === h.drug);
      return !choice?.doses.includes(h.dose.mg);
    });
    expect(unreachable).toEqual([]);
  });

  it('built and then refused: the over-10000 mg typed dose, and a held dose off the list for a class without a typed dose', () => {
    expect(cases.filter((c) => c.answer && !c.written).map((c) => c.name)).toEqual(['statin: a typed dose above 10000 mg is built, and the write refuses it']);
    expect(openings.filter((o) => o.answer && !o.written).map((o) => o.key)).toEqual(['ezetimibe']);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (MedicineSheetTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/medicine-sheet-cases.json'))).digest('hex');
    const swift = readFileSync(join(__dirname, '../../../ios/HealthRoadmapTests/MedicineSheetTableTests.swift'), 'utf8');
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
