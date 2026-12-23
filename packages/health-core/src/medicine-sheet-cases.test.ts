/**
 * US-77 (the record's medicines, Brad 2026-12-09) and AC19 (where the engine's words show): the medicine sheet's
 * rules as one table. Each row names a class, what the sheet holds, and the layout, the medicine the dose belongs to,
 * whether a dose is needed and the answer Save sends; `written` says recordMedicineWrite takes that answer. `openings`
 * pin what the sheet opens on for what the record holds, and `medicineChanges` pin a new medicine picked. Every held
 * listed dose is one the phone can reach: a strength of the medicine it belongs to. `heldDoses` pin a dose the sheet
 * holds as recorded (US-79 AC35). The web and Swift replay all four sections.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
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
const path = join(__dirname, '__fixtures__/medicine-sheet-cases.json');
const table = JSON.parse(readFileSync(path, 'utf8'));
const { cases, openings, medicineChanges }: { cases: Case[]; openings: Opening[]; medicineChanges: Change[] } = table;
const accepted = (answer: ReturnType<typeof medicineSheet>['answer']) =>
  answer !== null && answer !== 'unchanged' && recordMedicineWrite(answer) !== null;
const rows = recordMedicineRows([{ medicationKey: 'metformin', drugName: 'xr_1000', doseValue: null }]);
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
    if (built && built !== 'unchanged') expect(recordMedicineWrite(built) !== null).toBe(written);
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

  it('only the typed dose above 10000 mg reaches the writer and is refused', () => {
    expect([...cases, ...openings].filter(c => c.answer && !c.written).map(c => c.name))
      .toEqual(['statin: a typed dose above 10000 mg is built, and the write refuses it']);
  });

  it('US-79 AC35 holds an unlisted dose until a new choice', () => {
    const heldDoses = [
      { key: 'pcsk9i', drug: 'yes', dose: 140 },
      { key: 'ezetimibe', drug: 'ezetimibe', dose: 5, listed: 10 },
      { key: 'bempedoic_acid', drug: 'bempedoic_acid', dose: 90, change: 'bempedoic_acid_ezetimibe', listed: 180 },
      // A unit other than mg is held even when its number is a listed one.
      { key: 'pcsk9i', drug: 'yes', dose: 1, doseUnit: 'mL' },
      { key: 'ezetimibe', drug: 'ezetimibe', dose: 10, doseUnit: 'mcg', listed: 10 },
      { key: 'bempedoic_acid', drug: 'bempedoic_acid', dose: 180, doseUnit: 'mcg', change: 'bempedoic_acid_ezetimibe', listed: 180 },
    ].map(input => {
      const { key, drug, dose, doseUnit, change, listed } = input;
      const row = { ...rowOf(key), status: 'taking' as const, drug, dose, doseUnit };
      expect(recordMedicineRows([{ medicationKey: key, drugName: drug, doseValue: dose, doseUnit: doseUnit ?? 'mg' }])
        .find(r => r.key === key)).toMatchObject({ dose, ...(doseUnit && { doseUnit }) });
      const held = sheetStart(row);
      expect(held.dose).toEqual({ kind: 'held', mg: dose });
      expect(medicineSheet(row, held).answer).toBe('unchanged');
      expect(sheetPickMedicine(row, held, drug)).toEqual(held);
      const next = change ? sheetPickMedicine(row, held, change) : held;
      if (change) {
        expect(next.dose).toBeNull();
        expect(medicineSheet(row, next).answer).toBeNull();
      }
      const answer = medicineSheet(row, listed ? { ...next, dose: { kind: 'listed', mg: listed } } : next).answer;
      if (listed) expect(answer).toEqual({ key, status: 'taking', drug: change ?? drug, dose: listed });
      return { ...input, held, onOpen: medicineSheet(row, held).answer, next, answer };
    });
    // REGENERATE_MEDICINE_SHEET=1 npx vitest run medicine-sheet-cases --configLoader runner
    if (process.env.REGENERATE_MEDICINE_SHEET === '1') {
      const key = 'metformin';
      const held = sheetStart(rowOf(key));
      const stored = recordMedicineRows([{ medicationKey: key, drugName: 'xr_1000', doseValue: 1000, doseUnit: 'mg' }])
        .find(row => row.key === key)!;
      const { status, drug, dose } = stored;
      const generated = [
        ...cases.filter(c => c.key !== key),
        ...(['taking', 'notTaking', 'notTolerated'] as const).map(status => ({
          name: `metformin: ${status}`, key, held: { ...held, status },
        })),
      ].map(({ name, key, held }) => {
        const { layout, choice, needsDose, answer } = medicineSheet(rowOf(key), held);
        return { name, key, held, layout, choice: choice?.value ?? null, needsDose, answer, written: accepted(answer) };
      });
      const starts = [
        ...openings.filter(o => o.key !== key),
        { name: 'metformin: XR 1000mg/day', key, record: { status: 'taking' as const, drug: 'xr_1000', dose: null } },
        { name: 'metformin: XR 1000mg/day with 1000 mg stored', key, record: { status, drug, dose } },
      ].map(({ name, key, record }) => {
        const row = { ...rowOf(key), ...record };
        const held = sheetStart(row);
        const { answer } = medicineSheet(row, held);
        return { name, key, record, held, answer, written: accepted(answer) };
      });
      const changes = [
        ...medicineChanges.filter(c => c.key !== key),
        { name: 'metformin: XR 1000mg/day to IR 500mg/day', key, held, drug: 'ir_500' },
        { name: 'metformin: XR 1000mg/day with 1000 mg stored to IR 500mg/day', key, held: sheetStart(stored), drug: 'ir_500' },
      ].map(c => ({ ...c, next: sheetPickMedicine(rowOf(c.key), c.held, c.drug) }));
      writeFileSync(path, JSON.stringify({ ...table, cases: generated, openings: starts, medicineChanges: changes, heldDoses }, null, 2) + '\n');
    } else expect(table.heldDoses).toEqual(heldDoses);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (MedicineSheetTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/medicine-sheet-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/MedicineSheetTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
