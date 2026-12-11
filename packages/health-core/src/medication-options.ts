/** Medication options for the dropdowns, their dose rules, and the medication inputs. Re-exported by types.ts. */

// ===== Statin Configuration (BPAC 2021) =====
// Source: https://bpac.org.nz/2021/statins.aspx

/**
 * Available statin drugs with their dose options.
 * Alphabetical order for UI dropdown.
 */
export const STATIN_DRUGS: Record<string, { doses: number[]; unit: string }> = {
  atorvastatin: { doses: [10, 20, 40, 80], unit: 'mg' },
  pitavastatin: { doses: [1, 2, 4], unit: 'mg' },
  pravastatin: { doses: [20, 40], unit: 'mg' },
  rosuvastatin: { doses: [5, 10, 20, 40], unit: 'mg' },
  simvastatin: { doses: [10, 20, 40], unit: 'mg' }, // 80mg excluded (myopathy risk)
};

/**
 * Statin names for dropdown selection.
 */
export const STATIN_NAMES = [
  { value: 'none', label: 'Not taking' }, // US-06 AC30 (Brad 2026-12-12)
  { value: 'atorvastatin', label: 'Atorvastatin' },
  { value: 'pitavastatin', label: 'Pitavastatin' },
  { value: 'pravastatin', label: 'Pravastatin' },
  { value: 'rosuvastatin', label: 'Rosuvastatin' },
  { value: 'simvastatin', label: 'Simvastatin' },
  { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

/**
 * Potency equivalency table: approximate % LDL-C reduction per dose.
 * Based on BPAC 2021 statin potency table.
 */
export const STATIN_POTENCY: Record<string, Record<number, number>> = {
  rosuvastatin: { 5: 40, 10: 47, 20: 55, 40: 63 },
  atorvastatin: { 10: 30, 20: 40, 40: 47, 80: 55 },
  simvastatin: { 10: 30, 20: 35, 40: 40 },
  pravastatin: { 20: 30, 40: 40 },
  pitavastatin: { 1: 30, 2: 35, 4: 40 },
};

/**
 * Maximum potency achievable (rosuvastatin 40mg = 63% LDL reduction).
 */
export const MAX_STATIN_POTENCY = 63;

/**
 * Get available doses for a statin drug.
 */
export function getStatinDoses(drug: string): number[] {
  return STATIN_DRUGS[drug]?.doses ?? [];
}

/**
 * Get the potency (% LDL reduction) of a statin/dose combination.
 * Returns 0 for 'none' or invalid combinations.
 */
export function getCurrentPotency(drug: string | undefined, dose: number | null): number {
  if (!drug || drug === 'none' || drug === 'not_tolerated' || dose === null) return 0;
  return STATIN_POTENCY[drug]?.[dose] ?? 0;
}

/**
 * The listed dose a recorded dose is graded as (US-06 AC10): the dose itself
 * when listed, else the drug's nearest listed dose, the lower on a tie so a
 * step up is never skipped. Null with no finite dose, or for a drug with no
 * dose list (a prototype name such as 'constructor' has none). Sorts a copy,
 * so it does not rely on the list's order.
 */
export function gradedDose(drugs: Record<string, { doses: number[] }>, drug: string | undefined, dose: number | null): number | null {
  const listed = drug ? drugs[drug]?.doses : undefined;
  if (!listed || dose === null || !Number.isFinite(dose)) return null;
  const doses = listed.slice().sort((a, b) => a - b);
  const above = doses.findIndex((d) => d >= dose);
  if (above === -1) return doses.length ? doses[doses.length - 1] : null;
  if (above === 0) return doses[0];
  const lower = doses[above - 1], upper = doses[above];
  // Doubled, so a decimal tie stays a tie (1.35 between 1 and 1.7).
  return 2 * dose <= lower + upper ? lower : upper;
}

/**
 * Check if user can increase dose (a higher dose is listed above the graded one).
 */
export function canIncreaseDose(drug: string | undefined, dose: number | null): boolean {
  const graded = gradedDose(STATIN_DRUGS, drug, dose);
  return graded !== null && graded < Math.max(...getStatinDoses(drug!));
}

/**
 * Check if user should be suggested to switch to a higher potency statin.
 * Returns true if the graded dose is the statin's max but not the max overall potency.
 */
export function shouldSuggestSwitch(drug: string | undefined, dose: number | null): boolean {
  const graded = gradedDose(STATIN_DRUGS, drug, dose);
  if (graded === null || canIncreaseDose(drug, graded)) return false;
  const currentPotency = getCurrentPotency(drug, graded);
  return currentPotency > 0 && currentPotency < MAX_STATIN_POTENCY;
}

/**
 * Ezetimibe options for dropdown.
 */
export const EZETIMIBE_OPTIONS = [
  { value: 'not_yet', label: "Haven't tried yet" },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

export type EzetimibeValue = typeof EZETIMIBE_OPTIONS[number]['value'];

/**
 * Bempedoic acid options for dropdown.
 */
export const BEMPEDOIC_ACID_OPTIONS = [
  { value: 'not_yet', label: "Haven't tried yet" },
  { value: 'bempedoic_acid', label: 'Bempedoic acid (Nexletol)' },
  { value: 'bempedoic_acid_ezetimibe', label: 'Bempedoic acid with Ezetimibe (Nexlizet)' },
  { value: 'none', label: 'Not taking' },
  { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

export type BempedoicAcidValue = typeof BEMPEDOIC_ACID_OPTIONS[number]['value'];

/**
 * PCSK9i options for dropdown.
 */
export const PCSK9I_OPTIONS = [
  { value: 'not_yet', label: "Haven't tried yet" },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

export type Pcsk9iValue = typeof PCSK9I_OPTIONS[number]['value'];

// ===== GLP-1 Configuration =====

/**
 * Available GLP-1 drugs with their dose options.
 */
export const GLP1_DRUGS: Record<string, { doses: number[]; unit: string }> = {
  tirzepatide: { doses: [2.5, 5, 7.5, 10, 12.5, 15], unit: 'mg' },
  semaglutide_injection: { doses: [0.25, 0.5, 1, 1.7, 2.4], unit: 'mg' },
  semaglutide_oral: { doses: [3, 7, 14], unit: 'mg' },
  dulaglutide: { doses: [0.75, 1.5, 3, 4.5], unit: 'mg' },
};

/**
 * GLP-1 names for dropdown selection.
 */
export const GLP1_NAMES = [
  { value: 'none', label: "Haven't tried yet" },
  { value: 'tirzepatide', label: 'Tirzepatide (Mounjaro/Zepbound)' },
  { value: 'semaglutide_injection', label: 'Semaglutide injection (Ozempic/Wegovy)' },
  { value: 'semaglutide_oral', label: 'Semaglutide oral (Rybelsus)' },
  { value: 'dulaglutide', label: 'Dulaglutide (Trulicity)' },
  { value: 'other', label: 'Other GLP-1' },
  { value: 'no', label: 'No' }, { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

// ===== GLP-1 Escalation Configuration =====

/** The most potent GLP-1 drug — used as the switch target in escalation. */
export const MAX_GLP1_DRUG = 'tirzepatide';

/** Check if user can increase their current GLP-1 dose (a higher dose is listed above the graded one). */
export function canIncreaseGlp1Dose(drug: string | undefined, dose: number | null): boolean {
  const graded = gradedDose(GLP1_DRUGS, drug, dose);
  return graded !== null && graded < Math.max(...GLP1_DRUGS[drug as string].doses);
}

/** Check if user should switch to tirzepatide (on max dose of a less potent GLP-1). */
export function shouldSuggestGlp1Switch(drug: string | undefined, dose: number | null): boolean {
  if (!drug || drug === 'none' || drug === 'no' || drug === 'not_tolerated') return false;
  if (drug === 'other') return true;
  if (dose === null) return false;
  if (drug === MAX_GLP1_DRUG) return false;
  return !canIncreaseGlp1Dose(drug, dose);
}

// ===== SGLT2i Configuration =====

/**
 * Available SGLT2 inhibitor drugs with their dose options.
 */
export const SGLT2I_DRUGS: Record<string, { doses: number[]; unit: string }> = {
  empagliflozin: { doses: [10, 25], unit: 'mg' },
  dapagliflozin: { doses: [5, 10], unit: 'mg' },
  canagliflozin: { doses: [100, 300], unit: 'mg' },
};

/**
 * SGLT2i names for dropdown selection.
 */
export const SGLT2I_NAMES = [
  { value: 'none', label: "Haven't tried yet" },
  { value: 'empagliflozin', label: 'Empagliflozin (Jardiance)' },
  { value: 'dapagliflozin', label: 'Dapagliflozin (Farxiga)' },
  { value: 'canagliflozin', label: 'Canagliflozin (Invokana)' },
  { value: 'no', label: 'No' }, { value: 'not_tolerated', label: 'Not tolerated' },
] as const;

// ===== Metformin Configuration =====

/**
 * Metformin options for dropdown (formulation + daily dose).
 */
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

/**
 * Statin medication input with separate drug and dose (FHIR-compatible).
 */
export interface StatinInput {
  drug: string;        // e.g., 'atorvastatin', 'none', 'not_tolerated'
  dose: number | null; // e.g., 40, null for 'none'/'not_tolerated'
}

/**
 * GLP-1 medication input with separate drug and dose (FHIR-compatible).
 */
export interface Glp1Input {
  drug: string;        // e.g., 'tirzepatide', 'semaglutide_injection', 'none', 'not_tolerated'
  dose: number | null; // e.g., 2.5, null for 'none'/'not_tolerated'/'other'
}

/**
 * SGLT2i medication input with separate drug and dose (FHIR-compatible).
 */
export interface Sglt2iInput {
  drug: string;        // e.g., 'empagliflozin', 'none', 'not_tolerated'
  dose: number | null; // e.g., 10, null for 'none'/'not_tolerated'
}

/**
 * Medication inputs for the cholesterol and weight/diabetes medication cascades.
 */
export interface MedicationInputs {
  // Cholesterol cascade
  statin?: StatinInput;
  ezetimibe?: EzetimibeValue;
  bempedoicAcid?: BempedoicAcidValue;
  statinEscalation?: 'not_yet' | 'not_tolerated';
  pcsk9i?: Pcsk9iValue;
  // Weight & diabetes cascade
  glp1?: Glp1Input;
  glp1Escalation?: 'not_yet' | 'not_tolerated';
  sglt2i?: Sglt2iInput;
  metformin?: MetforminValue;
}
