import type { FileMedicationRecord as Row } from './medication-record';
import { recordMedicineRows } from './record-medicine-rows';
import type { RecordDrugKey } from './record-writes';

// Ordered combinations consume their components, including a repeated generic beside a brand.
export const HEALTH_RECORDS_MEDICATIONS = [
  ['bempedoic_acid', 'bempedoic_acid_ezetimibe', 'bempedoic acid + ezetimibe', 'Nexlizet'], // approved 2026-12-14
  ['ezetimibe', 'ezetimibe', 'ezetimibe + simvastatin', 'Vytorin'], // approved 2026-12-14
  ['statin', 'atorvastatin', 'atorvastatin', 'Lipitor'], // approved 2026-12-14
  ['statin', 'pitavastatin', 'pitavastatin', 'Livalo', 'Zypitamag'], // approved 2026-12-14
  ['statin', 'pravastatin', 'pravastatin', 'Pravachol'], // approved 2026-12-14
  ['statin', 'rosuvastatin', 'rosuvastatin', 'Crestor', 'Ezallor Sprinkle'], // approved 2026-12-14
  ['statin', 'simvastatin', 'simvastatin', 'Zocor', 'FloLipid'], // approved 2026-12-14
  ['ezetimibe', 'ezetimibe', 'ezetimibe', 'Zetia'], // approved 2026-12-14
  ['bempedoic_acid', 'bempedoic_acid', 'bempedoic acid', 'Nexletol'], // approved 2026-12-14
  ['pcsk9i', 'yes', 'evolocumab', 'Repatha'], // approved 2026-12-14
  ['pcsk9i', 'yes', 'alirocumab', 'Praluent'], // approved 2026-12-14
  ['pcsk9i', 'yes', 'inclisiran', 'Leqvio'], // approved 2026-12-14
  ['glp1', 'tirzepatide', 'tirzepatide', 'Mounjaro', 'Zepbound'], // approved 2026-12-14
  ['glp1', 'semaglutide_injection', 'semaglutide', 'Ozempic', 'Wegovy'], // approved 2026-12-14
  ['glp1', 'semaglutide_oral', 'semaglutide', 'Rybelsus'], // approved 2026-12-14
  ['glp1', 'dulaglutide', 'dulaglutide', 'Trulicity'], // approved 2026-12-14
  ['sglt2i', 'empagliflozin', 'empagliflozin', 'Jardiance'], // approved 2026-12-14
  ['sglt2i', 'dapagliflozin', 'dapagliflozin', 'Farxiga'], // approved 2026-12-14
  ['sglt2i', 'canagliflozin', 'canagliflozin', 'Invokana'], // approved 2026-12-14
] as const;

export const word = (pattern: string) => new RegExp('(?:^|[^\\p{L}\\p{M}])(?:' + pattern + ')(?![\\p{L}\\p{M}])', 'iu');
const excluded = word('no|not|never|avoid|hold|held|stop|stopped|discontinue|discontinued|allergy|allergies|allergic|intolerant');
const table = HEALTH_RECORDS_MEDICATIONS.map(([key, drug, generic, ...brands]) => ({
  key, drug, generic, brand: word(brands.join('|')), ingredients: generic.split(' + '),
}));
const singles = table.filter((t) => t.ingredients.length === 1).map((t) => ({ ...t, match: word(t.generic) }));
const pairs = table.filter((t) => t.ingredients.length === 2);
const classes = recordMedicineRows([]);
export interface Target {
  key: RecordDrugKey;
  drugs: string[];
  // PCSK9 has one sheet answer, but changing the ingredient can reopen a dismissal.
  ingredient?: string;
  dose: number | null;
  information: string[];
  label: string | null;
}

export function isOrder(r: Row) {
  return r.resourceType === 'MedicationOrder' ||
    (r.resourceType === 'MedicationRequest' && r.qualifiers.some((q) => q.path === 'intent' && q.value === 'order'));
}

function recognizedIngredients(r: Row) {
  const name = r.displayName;
  if (!name || excluded.test(name)) return null;
  // Coding displays may contradict the primary name. They can clarify form but never add an ingredient.
  const brands = table.filter((t) => t.brand.test(name));
  const ingredients = new Set(brands.flatMap((t) => t.ingredients));
  for (const t of singles) if (t.match.test(name)) ingredients.add(t.generic);
  for (const { display } of r.codes) {
    if (!display || display === name) continue;
    if (excluded.test(display) || singles.some((t) => (t.match.test(display) || t.brand.test(display)) && !ingredients.has(t.generic))
      || pairs.some((t) => t.brand.test(display) && t.ingredients.some((i) => !ingredients.has(i)))) return null;
  }
  return ingredients;
}

// Only a unique generic identifies a drug without a form. Semaglutide needs a resolved form.
const uniqueGenerics = table.filter(t => !table.some(other => other !== t && other.generic === t.generic));

export function stopBlockers(r: Row) {
  const ingredients = recognizedIngredients(r);
  if (!ingredients) return [];
  const resolved = resolveTargets(r, ingredients).flatMap(t => t.drugs.length === 1 ? t.drugs : []);
  return resolved.concat(uniqueGenerics.filter(t => t.ingredients.every(i => ingredients.has(i))).map(t => t.drug));
}

export function targets(r: Row): Target[] {
  const ingredients = recognizedIngredients(r);
  return ingredients ? resolveTargets(r, ingredients) : [];
}

function resolveTargets(r: Row, ingredients: Set<string>): Target[] {
  const name = r.displayName;
  if (!name) return [];
  const metformin = word('metformin').test(name);
  const pair = pairs.find((t) => t.ingredients.every((s) => ingredients.has(s)));
  // An unapproved second ingredient cannot inherit an approved one's plan choice.
  const ingredientsOnly = name.replace(/\b(?:(?:extended|delayed)[\p{Pd}−]release|film[\p{Pd}−]coated)\b/giu, ' ');
  const parts = ingredientsOnly.split(/[+,&]|(?<=[\p{L}\p{M}])\s*[\p{Pd}−]\s*(?=\p{L})|\b(?:and|with)\b|\/(?!\s*(?:\d*\.?\d*\s*)?(?:ml|dose|l|tablet|unit)\b)/iu);
  if (parts.length > 1 && parts.some((part) => !word('metformin').test(part)
    && !table.some((t) => t.brand.test(part)) && !singles.some((t) => t.match.test(part)))) return [];
  const target = (key: RecordDrugKey, drugs: string[], combination: boolean) => strength(r, name, key, drugs, combination);
  if (pair && ingredients.size === 2 && !metformin) {
    const first = target(pair.key, [pair.drug], true);
    return pair.key === 'ezetimibe' ? [first, target('statin', ['simvastatin'], true)] : [first];
  }
  if (ingredients.size !== 1) return [];
  const entry = singles.find((t) => ingredients.has(t.generic));
  if (!entry || (metformin && entry.key !== 'sglt2i')) return [];
  if (entry.key === 'pcsk9i') return [{ ...target(entry.key, [entry.drug], false), ingredient: entry.generic }];
  if (entry.generic !== 'semaglutide') return [target(entry.key, [entry.drug], metformin)];
  const routes = r.qualifiers.filter((q) => /\.route\..*(text|display)$/.test(q.path));
  const form = [name, ...r.codes.map((c) => c.display), ...routes.map((q) => q.value)].join(' ');
  const forms = singles.filter((t) => t.generic === entry.generic);
  const found = forms.filter((t) => t.brand.test(form) ||
    (t.drug === 'semaglutide_oral' ? word('oral|tablet') : word('injection|pen|subcutaneous')).test(form));
  return [target('glp1', (found.length ? found : forms).map((t) => t.drug), false)];
}

const mgStrengths = (name: string) => [...name.matchAll(/(?<![\d.,])\d+(?:\.\d+)?(?=\s*mg(?!\p{L}))/giu)].map(([s]) => s);

function strength(r: Row, name: string, key: RecordDrugKey, drugs: string[], combination: boolean): Target {
  const listed = classes.find((c) => c.key === key)?.choices.find((c) => c.value === drugs[0])?.doses ?? [];
  const strengths = mgStrengths(name);
  const clear = !/\b(?:pens?|vials?|ml|litres?|liters?|per|dose|injection|solution|suspension)\b|\d\s*(?:mg\s*)?(?:[-–—]|to)\s*\d|mg\s*\/\s*(?:\d*\.?\d*\s*)?(?:ml|dose|l)\b/i.test(name);
  const mg = strengths[0];
  const embedded = word('half|twice|two|every\\s+other\\s+day|weekly|alternate\\s+days|thrice').test(name);
  // Compare decimal strings before converting so even sub-ulp deviations cannot round onto a listed dose.
  const dose = clear && !embedded && !combination && key !== 'glp1' && key !== 'pcsk9i' && strengths.length === 1
    && !/[/%<>≤≥\d]/.test(name.replace(/\d+(?:\.\d+)?\s*mg/i, ''))
    && listed.some((n) => String(n) === mg.replace(/\.0+$/, '')) && consistent(r, Number(mg)) ? Number(mg) : null;
  const information = clear && !dose && word('tablet|tablets').test(name) ? strengths.map((s) => 'Tablet strength ' + s + ' mg') : [];
  return { key, drugs, dose, information, label: dose ? 'Strength from your record: confirm your dose' : null };
}

// Accept only an affirmative single daily instruction. A contradictory structured field vetoes free text.
function consistent(r: Row, mg: number) {
  if (r.codes.some(({ display }) => display && mgStrengths(display).some(s => s.replace(/\.0+$/, '') !== String(mg)))) return false;
  const fields = new Map(r.directions.map((d) => [d.path, d.value]));
  for (const [path, value] of fields) {
    if (path.startsWith('contained')) {
      if (/ingredient\[[1-9]|denominator|comparator/.test(path) || (path.endsWith('.value') && value !== mg)) return false;
      continue;
    }
    if (!/^dosageInstruction\[0\]\./.test(path)) return false;
    const base = path.slice(0, path.lastIndexOf('.') + 1);
    const get = (k: string) => fields.get(base + k);
    if (path.includes('.route.')) {
      if (/\.(text|display)$/.test(path) && !/^oral(?: route)?$/i.test(String(value))) return false;
    } else if (path.endsWith('.asNeededBoolean') && value === false) continue;
    else if (/\.repeat\.(frequency|period|periodUnits?)$/.test(path)) {
      if ((path.includes('periodUnit') && value !== 'd') || get('frequency') !== 1 || get('period') !== 1 || (get('periodUnit') ?? get('periodUnits')) !== 'd') return false;
    } else if (/\.(doseQuantity|quantityQuantity)\./.test(path) && !/doseAndRate\[[1-9]/.test(path)) {
      const unit = get('unit') ?? get('code');
      if (get('comparator') || (get('code') && get('unit') && get('code') !== get('unit')) || !(unit === 'mg' && get('value') === mg ||
        /^tablets?$/i.test(String(unit)) && get('value') === 1)) return false;
    } else if (!/^dosageInstruction\[0\]\.(?:text|patientInstruction|additionalInstructions\.text|additionalInstruction\[\d+\]\.text)$/.test(path) ||
      !/^(?:take )?(?:(?:one|1)(?: tablet)?(?: by mouth)? )?(?:once )?(?:daily|every day)\.?$/i.test(String(value))) return false;
  }
  return true;
}
