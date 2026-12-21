/**
 * The record profile's medicines as one pattern (Brad 2026-12-09, US-77): each class a row, its name and what the
 * record holds, and one sheet that records a status (not taking, taking, not tolerated), the medicine when the class
 * has more than one, and a dose from the repo's dose list, typed, or not sure. No file-schema change: every state
 * maps onto the medication rows the record already holds and is written through saveRecordMedication. Six standard rows and
 * a recorded Metformin formulation and dose only while taking it (US-06 AC38).
 */
import type { FileMedication } from './roadmap-file';
import type { RecordDrugKey } from './record-writes';
import type { MedicationSave } from './state-edits';
import { MEDICATION_TEXT as T } from './medication-fields';
import { savedDoseMg } from './chat-edit-dose';
import { BEMPEDOIC_ACID_OPTIONS, GLP1_DRUGS, GLP1_NAMES, METFORMIN_OPTIONS, SGLT2I_DRUGS, SGLT2I_NAMES, STATIN_DRUGS, STATIN_NAMES } from './types';

export type MedicineStatus = 'notTaking' | 'taking' | 'notTolerated';

/** One medicine the class can hold: its stored value, its name as the repo lists it, its doses in mg. */
export interface MedicineChoice { value: string; label: string; doses: number[] }

/** One class row: what the record holds and what the sheet offers. */
export interface MedicineRow {
  key: RecordDrugKey;
  /** The topic it sits in. */
  topic: 'cholesterol' | 'weight';
  label: string;
  /** Null when nothing is recorded: the row reads "Add". */
  status: MedicineStatus | null;
  /** What the row shows at its end: "Rosuvastatin 5 mg", "10 mg", "Taking", "Not taking"; null with no status. */
  summary: string | null;
  drug: string | null;
  dose: number | null;
  /** Recorded unit for a held dose. Defaults to mg. */
  doseUnit?: string;
  /** The medicines the sheet offers when taking; more than one shows a picker. */
  choices: MedicineChoice[];
  /** Whether a typed dose can be saved: false for a class whose dose is fixed (ezetimibe, bempedoic acid) or has none (PCSK9). */
  typedDose: boolean;
}

type Spec = { key: RecordDrugKey; topic: MedicineRow['topic']; label: string; choices: MedicineChoice[]; typedDose: boolean;
  /** The stored value for each status a class without its own drugs keeps (ezetimibe, PCSK9, bempedoic acid). */
  values: { notTaking: string; notTolerated: string; taking?: string } };

const drugs = (names: ReadonlyArray<{ value: string; label: string }>, table: Record<string, { doses: number[] }>): MedicineChoice[] =>
  names.filter((n) => !['none', 'no', 'not_tolerated'].includes(n.value)).map((n) => ({ value: n.value, label: n.label, doses: table[n.value]?.doses ?? [] }));

/** The classes, in topic order. Labels are the class names Brad gave (2026-12-09). */
const MEDICINE_CLASSES: readonly Spec[] = [
  { key: 'statin', topic: 'cholesterol', label: T.statinLabel, choices: drugs(STATIN_NAMES, STATIN_DRUGS), typedDose: true,
    values: { notTaking: 'none', notTolerated: 'not_tolerated' } },
  // Taking ezetimibe is stored as the drug's name, as the full form writes it (record-medication-form.ts); an
  // agent's 'yes' reads the same.
  { key: 'ezetimibe', topic: 'cholesterol', label: 'Ezetimibe', choices: [{ value: 'ezetimibe', label: 'Ezetimibe', doses: [10] }], typedDose: false,
    values: { notTaking: 'no', notTolerated: 'not_tolerated', taking: 'ezetimibe' } },
  { key: 'pcsk9i', topic: 'cholesterol', label: 'PCSK9 inhibitor', choices: [{ value: 'yes', label: 'PCSK9 inhibitor', doses: [] }], typedDose: false,
    values: { notTaking: 'no', notTolerated: 'not_tolerated', taking: 'yes' } },
  { key: 'bempedoic_acid', topic: 'cholesterol', label: T.bempedoicAcidLabel, typedDose: false,
    choices: BEMPEDOIC_ACID_OPTIONS.filter((o) => o.value.startsWith('bempedoic')).map((o) => ({ value: o.value, label: o.label, doses: [180] })),
    values: { notTaking: 'none', notTolerated: 'not_tolerated' } },
  { key: 'glp1', topic: 'weight', label: 'GLP-1', choices: drugs(GLP1_NAMES, GLP1_DRUGS), typedDose: true,
    values: { notTaking: 'none', notTolerated: 'not_tolerated' } },
  { key: 'sglt2i', topic: 'weight', label: 'SGLT2 inhibitor', choices: drugs(SGLT2I_NAMES, SGLT2I_DRUGS), typedDose: true,
    values: { notTaking: 'none', notTolerated: 'not_tolerated' } },
  // Each option already includes the dose. The sheet needs only the medicine picker.
  { key: 'metformin', topic: 'weight', label: 'Metformin', choices: drugs(METFORMIN_OPTIONS, {}), typedDose: false,
    values: { notTaking: 'no', notTolerated: 'not_tolerated' } },
];

export function medicineClassLabel(key: string): string | undefined {
  return MEDICINE_CLASSES.find(spec => spec.key === key)?.label;
}

type MedicineFields = Pick<FileMedication, 'medicationKey' | 'drugName' | 'doseValue'> & Partial<Pick<FileMedication, 'doseUnit'>>;

/** A class's row from the record's medication rows. A stored value no status names (a legacy 'not_yet') reads "Add". */
function rowOf(spec: Spec, held: MedicineFields | undefined): MedicineRow {
  const base = { key: spec.key, topic: spec.topic, label: spec.label, choices: spec.choices, typedDose: spec.typedDose };
  const value = held?.drugName ?? '';
  const nothing = { ...base, status: null, summary: null, drug: null, dose: null };
  // 'none' and 'no' are each list's "not taking" (the full form's "Haven't tried yet" and "No" read the same here).
  if (value === 'none' || value === 'no') return { ...base, status: 'notTaking', summary: 'Not taking', drug: null, dose: null };
  if (value === spec.values.notTolerated) return { ...base, status: 'notTolerated', summary: 'Not tolerated', drug: null, dose: null };
  const stored = value === 'yes' && spec.key === 'ezetimibe' ? 'ezetimibe' : value;
  const choice = spec.choices.find((c) => c.value === stored) ?? (spec.key === 'glp1' && value === 'other' ? { value, label: 'Other GLP-1', doses: [] } : undefined);
  if (!choice) return nothing;
  if (spec.key === 'metformin') return { ...base, status: 'taking', summary: choice.label, drug: stored, dose: null };
  const saved = held?.doseValue ?? null;
  // A typed-dose class reads its dose in mg (US-67 AC9); a microgram dose that is no plausible dose reads as none,
  // and the row shows it as saved.
  const dose = spec.typedDose && held ? savedDoseMg(held) : saved;
  // One-medicine classes show the dose alone ("10 mg"), or "Taking" with none; others the medicine, then its dose.
  // The row names the generic alone ("Semaglutide injection 1 mg"); the sheet lists the brands in brackets.
  const name = spec.choices.length > 1 || value === 'other' ? choice.label.replace(/\s*\(.*\)$/, '') : null;
  const unit = spec.typedDose ? 'mg' : held?.doseUnit || 'mg';
  const shown = dose != null ? `${dose} ${unit}` : saved != null ? `${saved} ${held?.doseUnit?.trim() ?? ''}`.trim() : null;
  const summary = [name, shown].filter(Boolean).join(' ') || 'Taking';
  return { ...base, status: 'taking', summary, drug: stored, dose, ...(unit !== 'mg' && { doseUnit: unit }) };
}

/** Metformin is editable only when a formulation and dose are recorded. */
export function recordMedicineRows(medications: readonly MedicineFields[]): MedicineRow[] {
  return MEDICINE_CLASSES.map((spec) => rowOf(spec, medications.find((m) => m.medicationKey === spec.key)))
    .filter(row => row.key !== 'metformin' || row.status === 'taking');
}

/** The sheet's answer. `drug` names a choice when taking (ignored for a one-medicine class); `dose` in mg, or null for "not sure". */
export interface MedicineAnswer { key: string; status: MedicineStatus; drug: string | null; dose: number | null }

/**
 * The row an answer writes, or null when the answer is not one the sheet offers: an unknown class or medicine, or a
 * typed dose where the class takes none (a fixed-dose class saves only its listed dose or "not sure").
 */
export function recordMedicineWrite(answer: MedicineAnswer): MedicationSave & { medicationKey: RecordDrugKey } | null {
  const spec = MEDICINE_CLASSES.find((s) => s.key === answer.key);
  if (!spec) return null;
  const row = (drugName: string, doseValue: number | null = null) => ({ medicationKey: spec.key, drugName, doseValue, doseUnit: doseValue == null ? null : 'mg' });
  if (answer.status === 'notTaking') return row(spec.values.notTaking);
  if (answer.status === 'notTolerated') return row(spec.values.notTolerated);
  const choice = spec.choices.length === 1 ? spec.choices[0] : spec.choices.find((c) => c.value === answer.drug);
  if (!choice) return null;
  const dose = answer.dose;
  if (dose != null && (!Number.isFinite(dose) || dose <= 0 || dose > 10000)) return null;
  if (dose != null && !spec.typedDose && !choice.doses.includes(dose)) return null;
  return row(spec.values.taking ?? choice.value, dose);
}
