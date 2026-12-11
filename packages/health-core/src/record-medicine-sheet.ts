// The medicine sheet's rules (US-77, Brad 2026-12-09), as the iPhone's sheet runs them today
// (ios/HealthRoadmap/MyData/MedicationsSection.swift MedicineSheet: `start`, `choice`, `layout(status:row:choice:)`,
// `answer`, and the medicine change that clears a dose the new medicine does not list),
// stated once and pinned by __fixtures__/medicine-sheet-cases.json. A pin only: no client reads this file yet, and
// the answer it builds is the one recordMedicineWrite (record-medicine-rows.ts) takes.
import { parseLocalisedNumber } from './parseNumber';
import type { MedicineAnswer, MedicineChoice, MedicineRow, MedicineStatus } from './record-medicine-rows';

/** The sheet's dose answer: a listed strength, a typed dose (its text as typed), or "Not sure"; null before a pick. */
export type SheetDose = { kind: 'listed'; mg: number } | { kind: 'typed'; text: string } | { kind: 'notSure' } | null;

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
  /** The answer Save sends, or null while it is incomplete (no medicine, no dose choice, an empty or zero typed dose). */
  answer: MedicineAnswer | null;
}

/** What the sheet opens on (Swift `start()`): the record's answers; with nothing recorded, "Taking" and no medicine
 *  (a one-medicine class's own). A held dose the medicine lists opens as that chip; any other held dose opens as the
 *  typed box holding it, for a class without a typed dose too; no held dose opens on "Not sure". Pure. */
export function sheetStart(row: Pick<MedicineRow, 'status' | 'drug' | 'dose' | 'choices'>): SheetAnswers {
  const status = row.status ?? 'taking';
  const drug = row.drug ?? (row.choices.length === 1 ? row.choices[0].value : null);
  if (row.status !== 'taking') return { status, drug, dose: null };
  const choice = choiceOf(row, drug);
  if (row.dose === null) return { status, drug, dose: { kind: 'notSure' } };
  if (choice?.doses.includes(row.dose)) return { status, drug, dose: { kind: 'listed', mg: row.dose } };
  // Swift writes the box with SupplementSheet.doseText (whole numbers without ".0", else Swift's String(Double)); it
  // matches JavaScript's String for doses from 0.0001 to 10000 mg, the write's range. Outside it the two may differ.
  return { status, drug, dose: { kind: 'typed', text: String(row.dose) } };
}

/** A new medicine picked (Swift `onChange(of: drug)`): a listed dose the new medicine does not list is cleared, so the
 *  sheet never holds a strength of another medicine. Pure. */
export function sheetPickMedicine(row: Pick<MedicineRow, 'choices'>, held: SheetAnswers, drug: string | null): SheetAnswers {
  const choice = choiceOf(row, drug);
  const d = held.dose;
  const keeps = d?.kind !== 'listed' || choice?.doses.includes(d.mg) === true;
  return { ...held, drug, dose: keeps ? d : null };
}

/** The medicine the dose belongs to: a one-medicine class's own, else the one picked (Swift `choice`). */
function choiceOf(row: Pick<MedicineRow, 'choices'>, drug: string | null): MedicineChoice | null {
  return (row.choices.length === 1 ? row.choices[0] : row.choices.find((c) => c.value === drug)) ?? null;
}

/** The sheet for one class row and what it holds. Pure. */
export function medicineSheet(row: Pick<MedicineRow, 'key' | 'choices' | 'typedDose'>, held: SheetAnswers): MedicineSheet {
  const choice = choiceOf(row, held.drug);
  const taking = held.status === 'taking';
  const needsDose = choice !== null && (choice.doses.length > 0 || row.typedDose);
  const medicine = taking && row.choices.length > 1;
  const dose = taking && needsDose;
  return {
    layout: { medicine, dose, words: dose ? 'dose' : medicine ? 'medicine' : 'status' },
    choice,
    needsDose,
    answer: answerOf(row.key, held, choice, needsDose),
  };
}

function answerOf(key: string, held: SheetAnswers, choice: MedicineChoice | null, needsDose: boolean): MedicineAnswer | null {
  if (held.status !== 'taking') return { key, status: held.status, drug: null, dose: null };
  if (!choice) return null;
  const d = held.dose;
  let mg: number | null;
  if (d === null) {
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
