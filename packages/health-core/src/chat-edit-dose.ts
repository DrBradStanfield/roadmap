import { GLP1_DRUGS, SGLT2I_DRUGS, STATIN_DRUGS } from './medication-options';
import { doseUnitOf } from './units-reported';

/** Listed doses per drug, in mg. */
const LISTED_DOSES: Record<string, Record<string, { doses: number[] }> | undefined> = {
  statin: STATIN_DRUGS, glp1: GLP1_DRUGS, sglt2i: SGLT2I_DRUGS,
};
const listedDoses = (medicationKey: string, drugName: string): number[] => LISTED_DOSES[medicationKey]?.[drugName]?.doses ?? [];

// With no listed doses, ask before saving a dose given in micrograms.
function plausibleMg(medicationKey: string, drugName: string, mcg: number): number | null {
  const mg = mcg / 1000; // not × 0.001: 700 × 0.001 is 0.7000000000000001
  return mg >= Math.min(...listedDoses(medicationKey, drugName)) / 10 ? mg : null;
}

export const DOSE_UNIT_ASK = 'Not saved: this dose is not in mg, or its micrograms do not make a usual dose of this medicine, ' +
  'or it has no unit and is above the highest listed dose of this medicine. ' +
  'Ask the user for the dose in mg, then propose it again with that dose and unit mg.';

// Ask before saving if the result is null.
// `statedDose` is the mg dose read from the drug name when the model gave no number.
export function chatDose(medicationKey: string, drugName: string, doseValue: number | null, doseUnit: string | null,
  statedDose: number | null = null): { doseValue: number | null; doseUnit: string | null } | null {
  if (doseValue === null) return statedDose === null ? { doseValue, doseUnit } : { doseValue: statedDose, doseUnit: 'mg' };
  if (doseUnit === null) {
    const doses = listedDoses(medicationKey, drugName);
    return doses.length > 0 && doseValue > Math.max(...doses) ? null : { doseValue, doseUnit };
  }
  const unit = doseUnitOf(doseUnit);
  if (unit === 'mg') return { doseValue, doseUnit };
  if (unit === 'mg/period') return { doseValue, doseUnit: 'mg' };
  if (unit !== 'mcg') return null;
  const mg = plausibleMg(medicationKey, drugName, doseValue);
  return mg === null ? null : { doseValue: mg, doseUnit: 'mg' };
}

// Without a dose table (ezetimibe, PCSK9), doseValue is a taken flag.
// Reading must leave the saved number and unit unchanged.
export function savedDoseMg(row: { medicationKey: string; drugName: string; doseValue: number | null; doseUnit?: string | null }): number | null {
  const { doseValue, doseUnit } = row;
  if (typeof doseValue !== 'number' || typeof doseUnit !== 'string' || doseUnitOf(doseUnit) !== 'mcg') return doseValue;
  if (!Object.prototype.hasOwnProperty.call(LISTED_DOSES, row.medicationKey)) return doseValue; // not Object.hasOwn: older WebKit
  return plausibleMg(row.medicationKey, row.drugName, doseValue);
}
