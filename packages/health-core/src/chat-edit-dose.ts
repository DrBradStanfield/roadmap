/** The dose a chat medication edit saves (US-67 AC2b). Every reader takes a dose in mg, the unit of the drug's listed
 *  doses. The rule this change chose: micrograms convert only when the result is a plausible dose of that medicine,
 *  taken as not below a tenth of its lowest listed dose; mg with a per-week or per-day suffix saves as mg; any other
 *  unit, or micrograms of a drug with no listed doses, is asked about before anything is saved. */
import { GLP1_DRUGS, SGLT2I_DRUGS, STATIN_DRUGS } from './medication-options';
import { doseUnitOf } from './units-reported';

/** Each drug question's listed doses, in mg (the dose tables the form and the plan's steps read). */
const LISTED_DOSES: Record<string, Record<string, { doses: number[] }> | undefined> = {
  statin: STATIN_DRUGS, glp1: GLP1_DRUGS, sglt2i: SGLT2I_DRUGS,
};

/** The tool_result for a dose the chat must ask about first (askFirst in run-roadmap.ts). */
export const DOSE_UNIT_ASK = 'Not saved: this dose is not in mg, or its micrograms do not make a usual dose of this medicine. ' +
  'Ask the user for the dose in mg, then propose it again with that dose and unit mg.';

/** The dose to save, or null when the person must be asked first. No number, no unit or an mg spelling: kept as stated.
 *  `statedDose` is a dose read from the drug name ("Ozempic 0.25mg"), used when the model gave no number: it is mg. */
export function chatDose(medicationKey: string, drugName: string, doseValue: number | null, doseUnit: string | null,
  statedDose: number | null = null): { doseValue: number | null; doseUnit: string | null } | null {
  if (doseValue === null) return statedDose === null ? { doseValue, doseUnit } : { doseValue: statedDose, doseUnit: 'mg' };
  if (doseUnit === null) return { doseValue, doseUnit };
  const unit = doseUnitOf(doseUnit);
  if (unit === 'mg') return { doseValue, doseUnit };
  if (unit === 'mg/period') return { doseValue, doseUnit: 'mg' }; // "mg/week": the suffix does not change the number
  if (unit !== 'mcg') return null;
  const mg = doseValue / 1000; // not × 0.001: 700 × 0.001 is 0.7000000000000001
  // A drug with no listed doses has no lowest dose (Math.min() is Infinity), so it is asked about.
  const lowest = Math.min(...(LISTED_DOSES[medicationKey]?.[drugName]?.doses ?? []));
  return mg >= lowest / 10 ? { doseValue: mg, doseUnit: 'mg' } : null;
}
