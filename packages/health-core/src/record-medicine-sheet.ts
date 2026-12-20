// Shared medicine sheet decisions (US-77 AC19, US-79 AC35).
import { parseLocalisedNumber } from './parseNumber';
import type { MedicineAnswer, MedicineChoice, MedicineRow, MedicineStatus } from './record-medicine-rows';

/** A held dose belongs to the recorded medicine. Null waits for a choice. */
export type SheetDose = { kind: 'listed'; mg: number } | { kind: 'held'; mg: number }
  | { kind: 'typed'; text: string } | { kind: 'notSure' } | null;

/** What the sheet holds: the status picked, the medicine picked (a value of the row's choices), the dose. */
export interface SheetAnswers { status: MedicineStatus; drug: string | null; dose: SheetDose }

/** Where the engine's refusal words show: under the status, the medicine picker or the dose (US-77 AC19). */
export type WordsPlace = 'status' | 'medicine' | 'dose';

export interface MedicineSheet {
  /** The sections drawn below the status, and the one whose footer carries the engine's words. */
  layout: { medicine: boolean; dose: boolean; words: WordsPlace };
  /** The medicine the dose belongs to: a one-medicine class's own, else the one picked; null before a pick. */
  choice: MedicineChoice | null;
  /** Save waits for a dose choice: the medicine has listed strengths, or the class takes a typed dose. */
  needsDose: boolean;
  /** Save sends an answer, closes without writing for unchanged, or waits on null. */
  answer: MedicineAnswer | 'unchanged' | null;
}

/** Open a recorded dose as listed, editable where typing is allowed, or held as read-only text. */
export function sheetStart(row: Pick<MedicineRow, 'status' | 'drug' | 'dose' | 'choices' | 'typedDose' | 'doseUnit'>): SheetAnswers {
  const status = row.status ?? 'taking';
  const drug = row.drug ?? (row.choices.length === 1 ? row.choices[0].value : null);
  if (row.status !== 'taking') return { status, drug, dose: null };
  const choice = choiceOf(row, drug);
  if (row.dose === null) return { status, drug, dose: { kind: 'notSure' } };
  if ((!row.doseUnit || row.doseUnit === 'mg') && choice?.doses.includes(row.dose)) return { status, drug, dose: { kind: 'listed', mg: row.dose } };
  if (!row.typedDose) return { status, drug, dose: { kind: 'held', mg: row.dose } };
  // Swift writes the box with SupplementSheet.doseText (whole numbers without ".0", else Swift's String(Double)); it
  // matches JavaScript's String for doses from 0.0001 to 10000 mg, the write's range. Outside it the two may differ.
  return { status, drug, dose: { kind: 'typed', text: String(row.dose) } };
}

/** A change clears held doses and any listed strength the new medicine lacks. */
export function sheetPickMedicine(row: Pick<MedicineRow, 'choices'>, held: SheetAnswers, drug: string | null): SheetAnswers {
  const choice = choiceOf(row, drug);
  const d = held.dose;
  const keeps = d?.kind === 'held' ? drug === held.drug : d?.kind !== 'listed' || choice?.doses.includes(d.mg);
  return { ...held, drug, dose: keeps ? d : null };
}

/** The medicine the dose belongs to: a one-medicine class's own, else the one picked (Swift `choice`). */
function choiceOf(row: Pick<MedicineRow, 'choices'>, drug: string | null): MedicineChoice | null {
  return (row.choices.length === 1 ? row.choices[0] : row.choices.find((c) => c.value === drug)) ?? null;
}

/** The sheet for one class row and what it holds. Pure. */
export function medicineSheet(row: Pick<MedicineRow, 'key' | 'choices' | 'typedDose' | 'drug'>, held: SheetAnswers): MedicineSheet {
  const choice = choiceOf(row, held.drug);
  const taking = held.status === 'taking';
  const needsDose = choice !== null && (choice.doses.length > 0 || row.typedDose);
  const medicine = taking && row.choices.length > 1;
  const unchanged = taking && held.dose?.kind === 'held' && held.drug === row.drug;
  const dose = taking && (needsDose || unchanged);
  return {
    layout: { medicine, dose, words: dose ? 'dose' : medicine ? 'medicine' : 'status' },
    choice,
    needsDose,
    answer: unchanged ? 'unchanged' : answerOf(row.key, held, choice, needsDose),
  };
}

function answerOf(key: string, held: SheetAnswers, choice: MedicineChoice | null, needsDose: boolean): MedicineAnswer | null {
  if (held.status !== 'taking') return { key, status: held.status, drug: null, dose: null };
  if (!choice) return null;
  const d = held.dose;
  let mg: number | null;
  if (d === null || d.kind === 'held') {
    if (needsDose) return null;
    mg = null;
  } else if (d.kind === 'listed') mg = d.mg;
  else if (d.kind === 'notSure') mg = null;
  else {
    // The typed box reads as the phone's typed numbers do (TypedNumber.read, parseLocalisedNumber's twin).
    const value = parseLocalisedNumber(d.text);
    if (value === undefined || !(value > 0)) return null;
    mg = value;
  }
  return { key, status: 'taking', drug: choice.value, dose: mg };
}
