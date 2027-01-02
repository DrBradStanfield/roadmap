// Statin drugs, doses and potency only: BPAC 2021 (https://bpac.org.nz/2021/statins.aspx).

export const STATIN_DRUGS: Record<string, { doses: number[]; unit: string }> = {
  atorvastatin: { doses: [10, 20, 40, 80], unit: 'mg' },
  pitavastatin: { doses: [1, 2, 4], unit: 'mg' },
  pravastatin: { doses: [20, 40], unit: 'mg' },
  rosuvastatin: { doses: [5, 10, 20, 40], unit: 'mg' },
  simvastatin: { doses: [10, 20, 40], unit: 'mg' }, // 80mg excluded (myopathy risk)
  // Taken, but the plan holds no doses or potency for these two, and the form does not offer them.
  fluvastatin: { doses: [], unit: 'mg' },
  lovastatin: { doses: [], unit: 'mg' },
};

/** The chat saves a statin the form does not offer with the capitals the person typed. */
export function statinRead(drugName: string): string {
  const drug = drugName.toLowerCase();
  return STATIN_DRUGS[drug]?.doses?.length === 0 ? drug : drugName;
}

export const STATIN_NAMES = [
  { value: 'none', label: "Haven't tried yet" },
  { value: 'atorvastatin', label: 'Atorvastatin' },
  { value: 'pitavastatin', label: 'Pitavastatin' },
  { value: 'pravastatin', label: 'Pravastatin' },
  { value: 'rosuvastatin', label: 'Rosuvastatin' },
  { value: 'simvastatin', label: 'Simvastatin' },
  { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

/** Approximate % LDL-C reduction per dose (BPAC 2021). */
export const STATIN_POTENCY: Record<string, Record<number, number>> = {
  rosuvastatin: { 5: 40, 10: 47, 20: 55, 40: 63 },
  atorvastatin: { 10: 30, 20: 40, 40: 47, 80: 55 },
  simvastatin: { 10: 30, 20: 35, 40: 40 },
  pravastatin: { 20: 30, 40: 40 },
  pitavastatin: { 1: 30, 2: 35, 4: 40 },
};

/** % LDL-C reduction (rosuvastatin 40mg). */
export const MAX_STATIN_POTENCY = 63;

export function getStatinDoses(drug: string): number[] {
  return STATIN_DRUGS[drug]?.doses ?? [];
}

/** Approximate % LDL-C reduction. Zero if the drug or dose is unlisted. */
export function getCurrentPotency(drug: string | undefined, dose: number | null): number {
  if (!drug || drug === 'none' || drug === 'not_tolerated' || dose === null) return 0;
  return STATIN_POTENCY[drug]?.[dose] ?? 0;
}

/** Choose the lower dose on a tie so a step up is never skipped. */
export function gradedDose(drugs: Record<string, { doses: number[] }>, drug: string | undefined, dose: number | null | undefined): number | null {
  const listed = drug ? drugs[drug]?.doses : undefined;
  if (!listed || dose == null || !Number.isFinite(dose)) return null;
  const doses = listed.slice().sort((a, b) => a - b);
  let lower: number | null = null;
  for (const upper of doses) {
    if (upper >= dose) {
      // Doubled so a decimal tie stays a tie (1.35 between 1 and 1.7).
      return lower !== null && 2 * dose <= lower + upper ? lower : upper;
    }
    lower = upper;
  }
  return lower;
}

export function canIncreaseDose(drug: string | undefined, dose: number | null): boolean {
  const graded = gradedDose(STATIN_DRUGS, drug, dose);
  return graded !== null && !!drug && graded < Math.max(...getStatinDoses(drug));
}

export function shouldSuggestSwitch(drug: string | undefined, dose: number | null | undefined): boolean {
  const graded = gradedDose(STATIN_DRUGS, drug, dose);
  if (graded === null || canIncreaseDose(drug, graded)) return false;
  const currentPotency = getCurrentPotency(drug, graded);
  return currentPotency > 0 && currentPotency < MAX_STATIN_POTENCY;
}

export const EZETIMIBE_OPTIONS = [
  { value: 'not_yet', label: "Haven't tried yet" },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

export type EzetimibeValue = typeof EZETIMIBE_OPTIONS[number]['value'];

export const BEMPEDOIC_ACID_OPTIONS = [
  { value: 'not_yet', label: "Haven't tried yet" },
  { value: 'bempedoic_acid', label: 'Bempedoic acid (Nexletol)' },
  { value: 'bempedoic_acid_ezetimibe', label: 'Bempedoic acid with Ezetimibe (Nexlizet)' },
  { value: 'none', label: 'Not taking' },
  { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

export type BempedoicAcidValue = typeof BEMPEDOIC_ACID_OPTIONS[number]['value'];

export const PCSK9I_OPTIONS = [
  { value: 'not_yet', label: "Haven't tried yet" },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

export type Pcsk9iValue = typeof PCSK9I_OPTIONS[number]['value'];

export const GLP1_DRUGS: Record<string, { doses: number[]; unit: string }> = {
  tirzepatide: { doses: [2.5, 5, 7.5, 10, 12.5, 15], unit: 'mg' },
  semaglutide_injection: { doses: [0.25, 0.5, 1, 1.7, 2.4], unit: 'mg' },
  semaglutide_oral: { doses: [3, 7, 14], unit: 'mg' },
  dulaglutide: { doses: [0.75, 1.5, 3, 4.5], unit: 'mg' },
};

export const GLP1_NAMES = [
  { value: 'none', label: "Haven't tried yet" },
  { value: 'tirzepatide', label: 'Tirzepatide (Mounjaro/Zepbound)' },
  { value: 'semaglutide_injection', label: 'Semaglutide injection (Ozempic/Wegovy)' },
  { value: 'semaglutide_oral', label: 'Semaglutide oral (Rybelsus)' },
  { value: 'dulaglutide', label: 'Dulaglutide (Trulicity)' },
  { value: 'other', label: 'Other GLP-1' },
  { value: 'no', label: 'No' }, { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

export const MAX_GLP1_DRUG = 'tirzepatide';

export function canIncreaseGlp1Dose(drug: string | undefined, dose: number | null): boolean {
  const graded = gradedDose(GLP1_DRUGS, drug, dose);
  const listed = drug ? GLP1_DRUGS[drug]?.doses : undefined;
  return graded !== null && !!listed && graded < Math.max(...listed);
}

export function shouldSuggestGlp1Switch(drug: string | undefined, dose: number | null): boolean {
  if (!drug || drug === 'none' || drug === 'no' || drug === 'not_tolerated') return false;
  if (drug === 'other') return true;
  if (dose === null) return false;
  if (drug === MAX_GLP1_DRUG) return false;
  return !canIncreaseGlp1Dose(drug, dose);
}

export const SGLT2I_DRUGS: Record<string, { doses: number[]; unit: string }> = {
  empagliflozin: { doses: [10, 25], unit: 'mg' },
  dapagliflozin: { doses: [5, 10], unit: 'mg' },
  canagliflozin: { doses: [100, 300], unit: 'mg' },
};

export const SGLT2I_NAMES = [
  { value: 'none', label: "Haven't tried yet" },
  { value: 'empagliflozin', label: 'Empagliflozin (Jardiance)' },
  { value: 'dapagliflozin', label: 'Dapagliflozin (Farxiga)' },
  { value: 'canagliflozin', label: 'Canagliflozin (Invokana)' },
  { value: 'no', label: 'No' }, { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

export const METFORMIN_OPTIONS = [
  { value: 'none', label: "Haven't tried yet" },
  { value: 'ir_500', label: 'IR 500mg/day' },
  { value: 'ir_1000', label: 'IR 1000mg/day' },
  { value: 'ir_1500', label: 'IR 1500mg/day' },
  { value: 'ir_2000', label: 'IR 2000mg/day' },
  { value: 'xr_500', label: 'XR 500mg/day' },
  { value: 'xr_1000', label: 'XR 1000mg/day' },
  { value: 'xr_1500', label: 'XR 1500mg/day' },
  { value: 'xr_2000', label: 'XR 2000mg/day' },
  { value: 'no', label: 'No' }, { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

export type MetforminValue = typeof METFORMIN_OPTIONS[number]['value'];

export interface StatinInput {
  drug: string;
  dose: number | null; // mg. Null for 'none' or 'not_tolerated'.
}

export interface Glp1Input {
  drug: string;
  dose: number | null; // mg. Null for 'none', 'no', 'not_tolerated' or 'other'.
}

export interface Sglt2iInput {
  drug: string;
  dose: number | null; // mg. Null for 'none', 'no' or 'not_tolerated'.
}

export interface MedicationInputs {
  statin?: StatinInput;
  ezetimibe?: EzetimibeValue;
  bempedoicAcid?: BempedoicAcidValue;
  statinEscalation?: 'not_yet' | 'not_tolerated';
  pcsk9i?: Pcsk9iValue;
  glp1?: Glp1Input;
  glp1Escalation?: 'not_yet' | 'not_tolerated';
  sglt2i?: Sglt2iInput;
  metformin?: MetforminValue;
  /** By medicationKey: a dose saved in words that are not a known every-day dose ("80 mg weekly"). */
  dosesAsSaved?: Record<string, string>;
}
