// US-79 AC29a: medicineSheetSave as one table, which the web's sheet replays too (RecordSheets.test.tsx).
import { expect, it } from 'vitest';
import table from './__fixtures__/medicine-sheet-save-cases.json';
import { recordMedicineRows, type MedicineRow } from './record-medicine-rows';
import { medicineSheetSave, type SheetAnswers } from './record-medicine-sheet';

it.each(table.cases)('US-79 AC29a Save: $name', ({ key, record, held, kind, answer }) => {
  const row = { ...recordMedicineRows([]).find(r => r.key === key)!, ...record as Pick<MedicineRow, 'status' | 'drug' | 'dose'> };
  expect(medicineSheetSave(row, held as SheetAnswers)).toEqual({ kind, ...(answer && { answer }) });
});
