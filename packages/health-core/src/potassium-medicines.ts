// Must match the classes in the fiber drink's warning (us-product-cards.ts).
// Read only to leave the fiber drink out of the suggested supplement list.
// No class, card, suggestion or text a person sees comes from this table.
import { medicationList } from './health-records-medications';
import { word } from './medication-recognition';
import type { RoadmapFile } from './roadmap-file';

export const POTASSIUM_RAISING_MEDICINES = {
  aceInhibitors: ['benazepril', 'captopril', 'cilazapril', 'enalapril', 'fosinopril', 'lisinopril', 'moexipril', 'perindopril', 'quinapril', 'ramipril', 'trandolapril'],
  angiotensinReceptorBlockers: ['azilsartan', 'candesartan', 'eprosartan', 'irbesartan', 'losartan', 'olmesartan', 'telmisartan', 'valsartan'],
  potassiumSparingDiuretics: ['amiloride', 'eplerenone', 'spironolactone', 'triamterene'],
} as const;

const GENERIC = word(Object.values(POTASSIUM_RAISING_MEDICINES).flat().join('|'));
const POTASSIUM_SALT = word('potassium\\s+(?:chloride|citrate|gluconate|bicarbonate|supplements?)');
const POTASSIUM_ALONE = /^\s*potassium(?!\s*[\p{L}\p{M}])/iu;

export const namesPotassiumRaisingMedicine = (name: string): boolean => GENERIC.test(name) || POTASSIUM_SALT.test(name) || POTASSIUM_ALONE.test(name);

/** Skip product names because the drink's own row is a product. */
export function potassiumRaisingMedicineRecorded(file: RoadmapFile, nowIso: string): boolean {
  const medicines = medicationList(file, nowIso).current.flat()
    .flatMap(({ row }) => [row.displayName, ...row.codes.map((c) => c.display)]);
  const supplements = file.supplements.filter((s) => s.status === 'active' && !s.supplementKey.startsWith('product_')).map((s) => s.supplementName);
  return [...medicines, ...supplements].some((name) => !!name && namesPotassiumRaisingMedicine(name));
}
