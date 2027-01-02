import { GLP1_DRUGS, SGLT2I_DRUGS, STATIN_DRUGS, statinRead } from './medication-options';
import { doseUnitOf } from './units-reported';
import { isTakingDrug } from './history-change';
import { medicationsToInputs, type DoseReader, type SavedMedicationRow } from './mappings';
import type { MedicationInputs } from './types';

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
  'Tell the user it was not saved. If their record already holds a medicine of this kind, say that it stays there with its old dose. ' +
  'Ask the user for the dose in mg, then propose it again with that dose and unit mg. ' +
  'For a medicine injected weekly or less often, propose the dose of one injection, in mg.';

export const TOTAL_ASK = 'Not saved. Tell the user their record is unchanged. Ask for the total dose in mg for one day before proposing it again. Never calculate it yourself.';

export const NOT_DAILY_ASK = 'Not saved: this is not an every-day dose, and this record keeps this medicine as a daily dose. ' +
  'Tell the user it was not saved. If their record already holds a medicine of this kind, say that it stays there with its old dose. ' +
  'Ask whether they take it every day, unless they have already answered that question. If they do, propose the dose they take each day, in mg. ' +
  'If they do not, ask nothing more, do not propose it and do not work out a daily dose: tell them this record keeps only a daily dose of it. Do not say how often they should take it.';

// Known words for every day pass. Any other wording may mean less often, so the chat asks.
const MICROGRAM = '(?:mcgs?|[uµμ]g|micro ?gram(?:me)?s?)';
const UNIT = `(?:mg|milli ?gram(?:me)?s?|${MICROGRAM}|g|grams?|units?|iu|ml|tablets?|pills?|capsules?)?`;
const DAY = '(?:daily|nightly|qd|od|qhs|q ?24 ?h|every-?day|d|(?:(?:per|an?|each|every|at|in the) )?(?:day|night|morning|evening|bedtime|24 ?h(?:ou)?rs?)|7 days (?:a|per) week|mon(?:day)?(?: to | ?- ?)sun(?:day)?)';
const PLAIN_UNIT = new RegExp(`^${UNIT}[\\s/,-]*$`, 'i');
const ONCE_A_DAY = new RegExp(`^(${UNIT})[\\s/,-]*(?:once|1 ?x)?[\\s/,-]*${DAY}$`, 'i');
const EVERY_DAY = new RegExp(String.raw`^${UNIT}[\s/,-]*(?:(?:once|(?:1|one) ?(?:x|times))?[\s/,-]*${DAY})?$`, 'i');
const MULTIPLE = 'multiple doses per day';
const COUNT = String.raw`(?:twice|thrice|(?:[2-9]|two|three|four|five|six)\s*(?:x|×|times?|doses?)|x\s*[2-9])[\s/,-]*${DAY}`;
const INTERVAL = String.raw`(?:(?:q|every|per|/)\s*(?:[1-9]|1[0-2]|four|six|eight|twelve)\s*h(?:(?:ou)?rs?)?|(?:[1-9]|1[0-2]|four|six|eight|twelve)\s*hourly)`;
const ABBREVIATION = 'bid|bd(?! (?:pen|needle|syringe))|tid|tds|qid|qds'; // BD is also a needle maker
const REPEATED = new RegExp(String.raw`\b(?:${COUNT}|${ABBREVIATION}|${INTERVAL}|(?:morning|am) (?:and|&) (?:in the |every |each |at )?(?:evening|night|pm))\b`, 'i');
const REPEATED_WORD = new RegExp(String.raw`^(?:${ABBREVIATION}|${INTERVAL}|${COUNT})$`, 'i');

// Route and form words say nothing about how often. "2x tablets" is a count, so a form word goes only right after mg or at the end.
// mg only, the unit of the listed doses. Without a unit, "2 po daily" may count tablets.
const MG = 'm(?:g|illi ?gram(?:me)?s?)';
const FORM = '(?:tablet|tab|capsule|cap)'; // not the plurals: they may mean more than one
const ROUTE_WORDS = /\b(?:by\s+mouth|po|oral(?:ly)?)\b/gi;
const FORM_WORDS = new RegExp(`^(${MG})[\\s,]+${FORM}\\b|[\\s,]+${FORM}$`, 'gi');
const STARTS_MG = new RegExp(`^${MG}\\b`, 'i');
const trimUnit = (unit: string) => unit.replace(/[\s,]+$/, '').trim();
function cleanUnit(unit: string): string {
  const clean = unit.replace(/[.()]/g, '').trim();
  const bare = trimUnit(trimUnit(clean.replace(ROUTE_WORDS, ' ')).replace(FORM_WORDS, '$1'));
  // "mg po" does not say every day. "mg po bid" stays as it is: only once a day counts here.
  return STARTS_MG.test(bare) && ONCE_A_DAY.test(bare) ? bare : clean;
}
// Any other GLP-1 is a weekly injection or may be one.
const DAILY_GLP1 = /^(semaglutide_oral|liraglutide|victoza|saxenda|byetta|lixisenatide|orforglipron)$/i;
const keptPerDay = (medicationKey: string, drugName: string) =>
  isTakingDrug(drugName) && (medicationKey === 'glp1' ? DAILY_GLP1.test(drugName) : medicationKey !== 'pcsk9i');
// Read here, not in doseUnitOf: that also draws saved rows, which must keep these words.
const ONCE_A_WEEK = /^\s*mg\s*(?:\/\s*wk|(?:once\s*a|per|every)\s*week)\s*$/i;
export function doseFrequency(unit?: string | null): 'daily' | 'multiple' | 'unknown' {
  if (typeof unit !== 'string' || !unit) return 'daily';
  // Long free text can identify repeated doses but never qualifies as a plain unit.
  const clean = unit.length > 64 ? unit.replace(/[.()]/g, '') : cleanUnit(unit);
  const text = clean.replace(/[\s-]+/g, ' ').replace(/\bmg(?=[a-z2-9])/gi, 'mg ');
  if (text === MULTIPLE || REPEATED.test(text)) return 'multiple';
  return unit.length <= 64 && EVERY_DAY.test(clean) ? 'daily' : 'unknown';
}

/** What the model is told when `chatDose` is null. */
export const doseAsk = (medicationKey: string, drugName: string, doseUnit: string | null): string => {
  const frequency = doseFrequency(doseUnit);
  if (frequency === 'multiple') return TOTAL_ASK;
  return frequency === 'unknown' && keptPerDay(medicationKey, drugName) ? NOT_DAILY_ASK : DOSE_UNIT_ASK;
};

// Ask before saving if the result is null.
// `statedDose` is the mg dose read from the drug name when the model gave no number.
export function chatDose(medicationKey: string, drugName: string, doseValue: number | null, doseUnit: string | null,
  statedDose: number | null = null): { doseValue: number | null; doseUnit: string | null } | null {
  if (!doseUnit?.trim()) doseUnit = null;
  const frequency = doseFrequency(doseUnit);
  if (frequency === 'multiple' && isTakingDrug(drugName)) return null;
  // A metformin answer names its daily dose.
  const hasDose = medicationKey === 'metformin' || doseValue !== null || statedDose !== null;
  if (hasDose && frequency === 'unknown' && keptPerDay(medicationKey, drugName)) return null;
  if (hasDose && doseUnit !== null && keptPerDay(medicationKey, drugName)) doseUnit = cleanUnit(doseUnit).replace(ONCE_A_DAY, '$1') || null;
  if (doseUnit !== null && doseUnit.length > 16) return null; // the longest unit an edit may carry
  if (medicationKey === 'metformin') return { doseValue: null, doseUnit: null };
  // A number in the drug name needs a plain unit after removing once-a-day words.
  if (doseValue === null && statedDose !== null && doseUnit !== null && keptPerDay(medicationKey, drugName) && !PLAIN_UNIT.test(doseUnit)) return null;
  if (doseValue === null) return statedDose === null ? { doseValue, doseUnit } : { doseValue: statedDose, doseUnit: 'mg' };
  if (doseUnit === null) {
    const doses = listedDoses(medicationKey, drugName);
    return doses.length > 0 && doseValue > Math.max(...doses) ? null : { doseValue, doseUnit };
  }
  const unit = medicationKey === 'glp1' && ONCE_A_WEEK.test(doseUnit) ? 'mg/period' : doseUnitOf(doseUnit);
  if (unit === 'mg') return { doseValue, doseUnit };
  if (unit === 'mg/period') return { doseValue, doseUnit: 'mg' };
  if (unit !== 'mcg') return null;
  const mg = plausibleMg(medicationKey, drugName, doseValue);
  return mg === null ? null : { doseValue: mg, doseUnit: 'mg' };
}

const STARTS_MICROGRAM = new RegExp(`^${MICROGRAM}`, 'i');
/** "mcg weekly" gives "mg weekly". Null for any other unit or wording. */
function microgramsAsMg(unit: string): string | null {
  if (doseUnitOf(unit) === 'mcg') return 'mg';
  if (unit.length > 64) return null; // as in doseFrequency
  const clean = cleanUnit(unit);
  if (clean.startsWith('\u039c')) return null; // not a micro sign, though the i flag folds it to one
  const mg = clean.replace(STARTS_MICROGRAM, 'mg');
  return mg !== clean && (EVERY_DAY.test(clean) || ONCE_A_WEEK.test(mg) || doseUnitOf(mg) !== null) ? mg : null;
}

const PERIOD = /^(?:once )?(?:weekly|fortnightly|monthly|(?:a|per|each|every) (?:week|month)|every (?:[1-9]\d? (?:days|weeks|months)|(?:mon|tues|wednes|thurs|fri|satur|sun)day))$/i;
const INJECTION_WORD = /^(?:injection|sc|subq|subcutaneous(?:ly)?)$/i;
const DAILY_WORDS = new RegExp(`^(?:(?:once|1 ?x|one time) )?${DAY}$`, 'i');
const frequencyOnly = (unit: string) => DAILY_WORDS.test(unit) || PERIOD.test(unit);

function savedMilligrams(clean: string): boolean {
  if (!/^(?:mgs?|milligrams?)(?: |$)/i.test(clean)) return false;
  const schedule = clean.split(' ').slice(1).filter(word => !INJECTION_WORD.test(word)).join(' ');
  return !schedule || frequencyOnly(schedule);
}

// Without a dose table (ezetimibe, PCSK9), doseValue is a taken flag.
// Reading must leave the saved number and unit unchanged.
export function savedDoseMg(row: { medicationKey: string; drugName: string; doseValue: number | null; doseUnit?: string | null }): number | null {
  const { doseValue, doseUnit } = row;
  if (typeof doseValue !== 'number' || typeof doseUnit !== 'string' || !doseUnit.trim()) return doseValue;
  if (!Object.prototype.hasOwnProperty.call(LISTED_DOSES, row.medicationKey)) return doseValue; // not Object.hasOwn: older WebKit
  if (doseUnit.length > 64) return null;
  if (microgramsAsMg(doseUnit) === null) {
    if (doseFrequency(doseUnit) === 'multiple') return doseValue; // AC9: the form keeps the number, planMedications withholds it.
    const clean = cleanUnit(doseUnit.trim().replace(/\s+/g, ' '));
    return doseUnitOf(doseUnit) || ONCE_A_WEEK.test(clean) || frequencyOnly(clean) || savedMilligrams(clean)
      || (STARTS_MG.test(clean) && EVERY_DAY.test(clean)) ? doseValue : null;
  }
  if (doseUnitOf(doseUnit) !== 'mcg' && keptPerDay(row.medicationKey, row.drugName) && doseFrequency(doseUnit) !== 'daily') return doseValue; // its dose is not known (US-06 AC42), and the chat gets its saved words
  return plausibleMg(row.medicationKey, row.drugName, doseValue);
}

type DoseRow = { medicationKey: string; drugName: unknown; doseValue: unknown; doseUnit?: unknown };
// Besides the single words EVERY_DAY knows, only these pass, so no other text from a saved unit reaches a prompt (US-15 AC11, as for drug names).
const DOSE_WORD = new RegExp('^(?:mc?g)?(?:mgs|by|mouth|po|oral(?:ly)?|milli|micro|tabs?|caps?|pens?|injections?|doses?|sc|subq|subcutaneous(?:ly)?|' +
  'once|twice|thrice|one|two|three|four|five|six|seven|eight|nine|ten|twelve|\\d{1,3}|st|nd|rd|th|x|times?|' +
  'an?|per|each|every|other|alternat(?:e|ing)|second|third|fourth|at|on|off|in|of|and|or|to|the|only|not|except|as|when|needed|required|with|after|before|food|meals?|' +
  'h|hrs?|hours?|hourly|am|pm|days|nights|mornings|evenings|w|x?wks?|x?weeks?|x?weekly|(?:bi|semi)(?:weekly)?|weekdays?|weekends?|fortnight(?:ly)?|months?|monthly|q|qwk?|[qe]o[dw]|[bt]iw|prn|' +
  'm|f|mwf|(?:mon|tues?|wed(?:s|nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:days?)?)$', 'i');
const UNIT_NOT_LISTED = '(unit not listed)';
const isDoseWord = (word: string) => EVERY_DAY.test(word) || REPEATED_WORD.test(word) || DOSE_WORD.test(word);

/** The unit as saved when it is not a known every-day one ("mg weekly"), else null. A chat client sends only this form of it; read twice, it stays the same. */
export function savedUnitWords({ drugName, doseValue, doseUnit }: DoseRow): string | null {
  if (typeof doseUnit !== 'string' || typeof drugName !== 'string' || !isTakingDrug(drugName)) return null;
  const unit = doseUnit.trim().replace(/\s+/g, ' ');
  const frequency = doseFrequency(unit);
  const multiple = frequency === 'multiple';
  if (typeof doseValue !== 'number' || !(doseValue > 0)) return multiple ? MULTIPLE : null;
  const fallback = multiple ? MULTIPLE : UNIT_NOT_LISTED;
  if (doseUnit.length > 40) return fallback;
  if (frequency === 'daily' || /^mgs$/i.test(unit) || DAILY_WORDS.test(unit)) return null;
  const words = unit.replace(/\./g, '').replace(/\d+/g, ' $& ').split(/[\s,()/&+×–-]+/);
  return words.every(isDoseWord) ? unit : fallback;
}

/** The words name the unit of the number sent. A weekly injection goes in mg; any other microgram dose with words goes as saved, and the server reads it with `savedDoseMg`. */
export function sentDose(row: Parameters<typeof savedDoseMg>[0]): { doseValue: number | null; doseUnit?: string } {
  const doseValue = savedDoseMg(row);
  const words = savedUnitWords(row);
  if (!words) return { doseValue };
  if (doseValue === null || doseValue === row.doseValue) return { doseValue: row.doseValue, doseUnit: words };
  const unit = row.doseUnit!; // converted, so it holds known words only
  const mg = doseFrequency(unit) !== 'daily' && microgramsAsMg(unit);
  return mg ? { doseValue, doseUnit: mg.replace(/\s+/g, ' ') } : { doseValue: row.doseValue, doseUnit: unit };
}

/** The dose with those words ("80 mg weekly"), else null. */
export function savedDoseWords(row: DoseRow): string | null {
  const unit = savedUnitWords(row);
  if (unit === MULTIPLE || row.doseValue == null) return unit;
  return unit && `${row.doseValue} ${unit}`;
}

/** Adds `dosesAsSaved` beside the plan's medicines. With only daily doses the object is returned as it is. */
export function withSavedDoses<T extends object>(medications: T, rows: readonly DoseRow[]): T {
  // The last row of a medicine counts, as in medicationsToInputs.
  const words = Object.entries(Object.fromEntries(rows.map((row) => [row.medicationKey, savedDoseWords(row)]))).filter(([, w]) => w);
  return words.length ? { ...medications, dosesAsSaved: Object.fromEntries(words) } : medications;
}

/** The medicines as the plan reads them. A listed medicine kept per day but not saved as every-day counts as taken, with its dose not known. */
export function planMedications(rows: readonly SavedMedicationRow[], readDose: DoseReader): MedicationInputs {
  const listedStatin = (row: SavedMedicationRow) => row.medicationKey === 'statin' && Object.prototype.hasOwnProperty.call(STATIN_DRUGS, statinRead(row.drugName)); // not every one has doses
  const notDailyDose = (row: SavedMedicationRow) => (listedStatin(row) || listedDoses(row.medicationKey, row.drugName).length > 0)
    && keptPerDay(row.medicationKey, row.drugName) && savedUnitWords(row) !== null;
  const medicines = medicationsToInputs(rows, row => doseFrequency(row.doseUnit) === 'multiple' || notDailyDose(row) ? null : readDose(row));
  const result = withSavedDoses(medicines, rows);
  // Metformin has no separate dose field. Keep the frequency without asserting a daily total.
  if (doseFrequency(result.dosesAsSaved?.metformin) === 'multiple') delete result.metformin;
  return result;
}
