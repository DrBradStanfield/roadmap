/** The dose a chat medication edit saves (US-67 AC2b, AC10), and the mg number every reader takes from a saved dose
 *  (AC9). Every reader takes a dose in mg, the unit of the drug's listed doses. The rule this change chose: micrograms
 *  convert only when the result is a plausible dose of that medicine, taken as not below a tenth of its lowest listed
 *  dose; mg with a per-week or per-day suffix saves as mg; a number with no unit above the drug's highest listed dose,
 *  any other unit, or micrograms of a drug with no listed doses, is asked about before anything is saved. */
import { GLP1_DRUGS, SGLT2I_DRUGS, STATIN_DRUGS } from './medication-options';
import { doseUnitOf } from './units-reported';

/** Each drug question's listed doses, in mg (the dose tables the form and the plan's steps read). */
const LISTED_DOSES: Record<string, Record<string, { doses: number[] }> | undefined> = {
  statin: STATIN_DRUGS, glp1: GLP1_DRUGS, sglt2i: SGLT2I_DRUGS,
};
const listedDoses = (medicationKey: string, drugName: string): number[] => LISTED_DOSES[medicationKey]?.[drugName]?.doses ?? [];

/** Micrograms as mg when that is a plausible dose of the drug, else null. A drug with no listed doses has no lowest
 *  dose (Math.min() is Infinity), so it gets null. */
function plausibleMg(medicationKey: string, drugName: string, mcg: number): number | null {
  const mg = mcg / 1000; // not × 0.001: 700 × 0.001 is 0.7000000000000001
  return mg >= Math.min(...listedDoses(medicationKey, drugName)) / 10 ? mg : null;
}

/** The tool_result for a dose the chat must ask about first (askFirst in run-roadmap.ts). */
export const DOSE_UNIT_ASK = 'Not saved: this dose is not in mg, or its micrograms do not make a usual dose of this medicine, ' +
  'or it has no unit and is above the highest listed dose of this medicine. ' +
  'Ask the user for the dose in mg, then propose it again with that dose and unit mg.';

/** The dose to save, or null when the person must be asked first. No number, or an mg spelling: kept as stated. No
 *  unit: kept as stated unless above the drug's highest listed dose ("250 of Ozempic").
 *  `statedDose` is a dose read from the drug name ("Ozempic 0.25mg"), used when the model gave no number: it is mg. */
export function chatDose(medicationKey: string, drugName: string, doseValue: number | null, doseUnit: string | null,
  statedDose: number | null = null): { doseValue: number | null; doseUnit: string | null } | null {
  if (doseValue === null) return statedDose === null ? { doseValue, doseUnit } : { doseValue: statedDose, doseUnit: 'mg' };
  if (doseUnit === null) {
    const doses = listedDoses(medicationKey, drugName);
    return doses.length > 0 && doseValue > Math.max(...doses) ? null : { doseValue, doseUnit };
  }
  const unit = doseUnitOf(doseUnit);
  if (unit === 'mg') return { doseValue, doseUnit };
  if (unit === 'mg/period') return { doseValue, doseUnit: 'mg' }; // "mg/week": the suffix does not change the number
  if (unit !== 'mcg') return null;
  const mg = plausibleMg(medicationKey, drugName, doseValue);
  return mg === null ? null : { doseValue: mg, doseUnit: 'mg' };
}

/** The mg number every reader takes from a saved medication row (US-67 AC9). In a class with a dose table (statin,
 *  GLP-1, SGLT2 inhibitor) a microgram unit reads as the number divided by 1000 when that is a plausible dose of the
 *  drug, else as no dose. Any other class keeps its dose as saved, a flag that it is taken (ezetimibe, PCSK9); any
 *  other unit, or none, reads as saved. Reading never writes: the row keeps its number and unit. */
export function savedDoseMg(row: { medicationKey: string; drugName: string; doseValue: number | null; doseUnit?: string | null }): number | null {
  const { doseValue, doseUnit } = row;
  if (typeof doseValue !== 'number' || typeof doseUnit !== 'string' || doseUnitOf(doseUnit) !== 'mcg') return doseValue;
  if (!Object.prototype.hasOwnProperty.call(LISTED_DOSES, row.medicationKey)) return doseValue; // not Object.hasOwn: older WebKit
  return plausibleMg(row.medicationKey, row.drugName, doseValue);
}
