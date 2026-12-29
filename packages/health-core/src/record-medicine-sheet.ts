import { parseLocalisedNumber } from './parseNumber';
import type { MedicineAnswer, MedicineChoice, MedicineRow, MedicineStatus } from './record-medicine-rows';

/** A held dose is read-only and belongs to the recorded medicine. Null waits for a choice. */
export type SheetDose = { kind: 'listed'; mg: number } | { kind: 'held'; mg: number }
  | { kind: 'typed'; text: string } | { kind: 'notSure' } | null;

/** The drug is a value from the row's choices. */
export interface SheetAnswers { status: MedicineStatus; drug: string | null; dose: SheetDose }

export type WordsPlace = 'status' | 'medicine' | 'dose';

export interface MedicineSheet {
  /** The sections below the status and the footer that carries the engine's refusal words. */
  layout: { medicine: boolean; dose: boolean; words: WordsPlace };
  /** The medicine the dose belongs to, null before a pick in a multi-medicine class. */
  choice: MedicineChoice | null;
  /** The medicine has listed strengths or the class takes a typed dose. */
  needsDose: boolean;
  /** The answer the sheet holds, 'unchanged' for a held dose, null when it has none. What Save does with it: medicineSheetSave. */
  answer: MedicineAnswer | 'unchanged' | null;
}

export function sheetStart(row: Pick<MedicineRow, 'status' | 'drug' | 'dose' | 'choices' | 'typedDose' | 'doseUnit'>): SheetAnswers {
  const status = row.status ?? 'taking';
  const drug = row.drug ?? (row.choices.length === 1 ? row.choices[0].value : null);
  if (row.status !== 'taking') return { status, drug, dose: null };
  const choice = choiceOf(row, drug);
  // The saved dose does not read as mg, so any pick is a change.
  if (row.typedDose && row.doseUnit && row.doseUnit !== 'mg') return { status, drug, dose: null };
  if (row.dose === null) return { status, drug, dose: { kind: 'notSure' } };
  if ((!row.doseUnit || row.doseUnit === 'mg') && choice?.doses.includes(row.dose)) return { status, drug, dose: { kind: 'listed', mg: row.dose } };
  if (!row.typedDose) return { status, drug, dose: { kind: 'held', mg: row.dose } };
  // Swift's SupplementSheet.doseText matches JS String for doses from 0.0001 to 10000 mg.
  // Outside that range the two may differ.
  return { status, drug, dose: { kind: 'typed', text: String(row.dose) } };
}

/** Changing medicine clears held doses and any listed strength the new medicine lacks. */
export function sheetPickMedicine(row: Pick<MedicineRow, 'choices'>, held: SheetAnswers, drug: string | null): SheetAnswers {
  const choice = choiceOf(row, drug);
  const d = held.dose;
  const keeps = d?.kind === 'held' ? drug === held.drug : d?.kind !== 'listed' || choice?.doses.includes(d.mg);
  return { ...held, drug, dose: keeps ? d : null };
}

function choiceOf(row: Pick<MedicineRow, 'choices'>, drug: string | null): MedicineChoice | null {
  return (row.choices.length === 1 ? row.choices[0] : row.choices.find((c) => c.value === drug)) ?? null;
}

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

export type MedicineSave = { kind: 'wait' } | { kind: 'close' } | { kind: 'write'; answer: MedicineAnswer };

/** What Save does. `row` is the row the sheet opened with, never a newer one: another device may have changed the record since. */
export function medicineSheetSave(row: Pick<MedicineRow, 'key' | 'status' | 'drug' | 'dose' | 'doseUnit' | 'choices' | 'typedDose'>, held: SheetAnswers): MedicineSave {
  const { answer } = medicineSheet(row, held);
  if (!answer) return { kind: 'wait' };
  // A first answer always writes.
  const opened = row.status && medicineSheet(row, sheetStart(row)).answer;
  return answer === 'unchanged' || JSON.stringify(answer) === JSON.stringify(opened) ? { kind: 'close' } : { kind: 'write', answer };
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
    // Typed numbers must read the same way as on the phone (TypedNumber.read).
    const value = parseLocalisedNumber(d.text);
    if (value === undefined || !(value > 0)) return null;
    mg = value;
  }
  return { key, status: 'taking', drug: choice.value, dose: mg };
}
