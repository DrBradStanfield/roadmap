import type { FileMedication } from './roadmap-file';
import type { RecordDrugKey } from './record-writes';
import type { MedicationSave } from './state-edits';
import { MEDICATION_TEXT as T } from './medication-fields';
import { doseFrequency, savedDoseMg } from './chat-edit-dose';
import { doseUnitOf } from './units-reported';
import { BEMPEDOIC_ACID_OPTIONS, GLP1_DRUGS, GLP1_NAMES, METFORMIN_OPTIONS, SGLT2I_DRUGS, SGLT2I_NAMES, STATIN_DRUGS, STATIN_NAMES } from './types';

export type MedicineStatus = 'notTaking' | 'taking' | 'notTolerated';

/** Doses in mg. */
export interface MedicineChoice { value: string; label: string; doses: number[] }

export interface MedicineRow {
  key: RecordDrugKey;
  topic: 'cholesterol' | 'weight';
  label: string;
  /** Null reads "Add", including for an unrecognized stored value. */
  status: MedicineStatus | null;
  summary: string | null;
  drug: string | null;
  dose: number | null;
  /** Defaults to mg. With a typed dose, set only when the saved dose does not read as mg. */
  doseUnit?: string;
  choices: MedicineChoice[];
  /** False for a fixed dose or a class with no dose. */
  typedDose: boolean;
}

type Spec = { key: RecordDrugKey; topic: MedicineRow['topic']; label: string; choices: MedicineChoice[]; typedDose: boolean;
  values: { notTaking: string; notTolerated: string; taking?: string } };

const drugs = (names: ReadonlyArray<{ value: string; label: string }>, table: Record<string, { doses: number[] }>): MedicineChoice[] =>
  names.filter((n) => !['none', 'no', 'not_tolerated'].includes(n.value)).map((n) => ({ value: n.value, label: n.label, doses: table[n.value]?.doses ?? [] }));

const MEDICINE_CLASSES: readonly Spec[] = [
  { key: 'statin', topic: 'cholesterol', label: T.statinLabel, choices: drugs(STATIN_NAMES, STATIN_DRUGS), typedDose: true,
    values: { notTaking: 'none', notTolerated: 'not_tolerated' } },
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
  // Each option already includes the dose.
  { key: 'metformin', topic: 'weight', label: 'Metformin', choices: drugs(METFORMIN_OPTIONS, {}), typedDose: false,
    values: { notTaking: 'no', notTolerated: 'not_tolerated' } },
];

export function medicineClassLabel(key: string): string | undefined {
  return MEDICINE_CLASSES.find(spec => spec.key === key)?.label;
}

type MedicineFields = Pick<FileMedication, 'medicationKey' | 'drugName' | 'doseValue'> & Partial<Pick<FileMedication, 'doseUnit'>>;

function rowOf(spec: Spec, held: MedicineFields | undefined): MedicineRow {
  const base = { key: spec.key, topic: spec.topic, label: spec.label, choices: spec.choices, typedDose: spec.typedDose };
  const value = held?.drugName ?? '';
  const nothing = { ...base, status: null, summary: null, drug: null, dose: null };
  if (value === 'none' || value === 'no') return { ...base, status: 'notTaking', summary: 'Not taking', drug: null, dose: null };
  if (value === spec.values.notTolerated) return { ...base, status: 'notTolerated', summary: 'Not tolerated', drug: null, dose: null };
  const stored = value === 'yes' && spec.key === 'ezetimibe' ? 'ezetimibe' : value;
  const choice = spec.choices.find((c) => c.value === stored) ?? (spec.key === 'glp1' && value === 'other' ? { value, label: 'Other GLP-1', doses: [] } : undefined);
  if (!choice) return nothing;
  if (spec.key === 'metformin') return { ...base, status: 'taking', summary: choice.label, drug: doseFrequency(held?.doseUnit) === 'multiple' ? null : stored, dose: null };
  const saved = held?.doseValue ?? null;
  const name = spec.choices.length > 1 || value === 'other' ? choice.label.replace(/\s*\(.*\)$/, '') : null;
  const savedUnit = held?.doseUnit?.trim() || 'mg';
  const read = doseUnitOf(savedUnit);
  // The number must be in the unit it is shown with. An implausible microgram dose reads as null in mg but still shows as saved.
  const dose = held && read !== null ? savedDoseMg(held) : saved;
  const inMg = saved === null || (read === 'mcg' ? dose !== null : read !== null);
  const unit = spec.typedDose && inMg ? 'mg' : savedUnit;
  const shown = dose != null ? `${dose} ${/week/i.test(savedUnit) ? savedUnit : unit}` : saved != null ? `${saved} ${held?.doseUnit?.trim() ?? ''}`.trim() : null;
  const summary = [name, shown].filter(Boolean).join(' ') || 'Taking';
  return { ...base, status: 'taking', summary, drug: stored, dose, ...(unit !== 'mg' && { doseUnit: unit }) };
}

/** Metformin is editable only with a recorded formulation and dose. */
export function recordMedicineRows(medications: readonly MedicineFields[]): MedicineRow[] {
  return MEDICINE_CLASSES.map((spec) => rowOf(spec, medications.find((m) => m.medicationKey === spec.key)))
    .filter(row => row.key !== 'metformin' || row.status === 'taking');
}

/** Dose in mg, or null for "not sure". A one-medicine class ignores drug. */
export interface MedicineAnswer { key: string; status: MedicineStatus; drug: string | null; dose: number | null }

export const MEDICINE_ANSWER_REFUSED = 'That is not an answer this medicine offers.';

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
