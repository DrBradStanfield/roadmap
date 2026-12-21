// US-80 AC27: the medicines the fiber drink's warning names, by generic name, read only to leave its row out
// of the suggested supplement list. No class, card, suggestion or text a person sees comes from this table.
import { medicationList } from './health-records-medications';
import { word } from './medication-recognition';
import type { RoadmapFile } from './roadmap-file';

/** The four classes the drink's warning names, by generic name (owner, 2026-12-21). Potassium supplements are matched
 *  by the POTASSIUM pattern below. */
export const POTASSIUM_RAISING_MEDICINES = {
  aceInhibitors: ['benazepril', 'captopril', 'cilazapril', 'enalapril', 'fosinopril', 'lisinopril', 'moexipril', 'perindopril', 'quinapril', 'ramipril', 'trandolapril'],
  angiotensinReceptorBlockers: ['azilsartan', 'candesartan', 'eprosartan', 'irbesartan', 'losartan', 'olmesartan', 'telmisartan', 'valsartan'],
  potassiumSparingDiuretics: ['amiloride', 'eplerenone', 'spironolactone', 'triamterene'],
} as const;

const GENERIC = word(Object.values(POTASSIUM_RAISING_MEDICINES).flat().join('|'));
/** A potassium salt (chloride, citrate, gluconate, bicarbonate) or "potassium supplement" anywhere in the name, or a
 *  name that starts with "potassium" and has no word after it but a dose or punctuation. A salt of another drug
 *  ("penicillin V potassium"), "Potassium iodide" and a name that goes on with another word do not match. */
const POTASSIUM_SALT = word('potassium\\s+(?:chloride|citrate|gluconate|bicarbonate|supplements?)');
const POTASSIUM_ALONE = /^\s*potassium(?!\s*[\p{L}\p{M}])/iu;

/** Whether a medicine or supplement name names one of the four classes: whole words, any case, so a combination
 *  ("lisinopril-hydrochlorothiazide", "sacubitril/valsartan") matches and a longer word holding a name does not. */
export const namesPotassiumRaisingMedicine = (name: string): boolean => GENERIC.test(name) || POTASSIUM_SALT.test(name) || POTASSIUM_ALONE.test(name);

/** Whether the record holds a current medicine (Health Records, as the medicine list reads it at `nowIso`) or an
 *  active supplement that names one of the four classes. A product row is never read: the drink's own row is one. */
export function potassiumRaisingMedicineRecorded(file: RoadmapFile, nowIso: string): boolean {
  const medicines = medicationList(file, nowIso).current.flat()
    .flatMap(({ row }) => [row.displayName, ...row.codes.map((c) => c.display)]);
  const supplements = file.supplements.filter((s) => s.status === 'active' && !s.supplementKey.startsWith('product_')).map((s) => s.supplementName);
  return [...medicines, ...supplements].some((name) => !!name && namesPotassiumRaisingMedicine(name));
}
