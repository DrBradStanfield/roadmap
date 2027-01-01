import { compareLabels } from './english';
import { LPA_UNITS, rangeFault, toCanonicalValue, type MetricType, type UnitSystem } from './units';
import { getDisplayLabel, getDisplayRange } from './units-display';
import { reportedToCanonical } from './units-reported';
import { acceptedLabUnits, foldName, isLooseCatalogueName, LAB_CATALOG, looseFold, normalizeLabUnit, resolveLabCatalogEntry, type LabCatalogEntry } from './lab-catalog';
import { comparatorOf, type Comparator } from './lab-limits';
import { METRIC_LABELS } from './mappings';
import { BLOOD_KEYS } from './roadmap-file';
import type { ExtractedValue } from './lab-extraction-contract';

export const VALID_METRICS: MetricType[] = [
  'hba1c', 'ldl', 'total_cholesterol', 'hdl', 'triglycerides',
  'apob', 'creatinine', 'psa', 'lpa', 'systolic_bp', 'diastolic_bp',
];

/** Also rendered into the extractor prompt's TARGET METRICS block. */
export const CORE_METRIC_ALIASES: Record<MetricType, string[]> = {
  ldl: ['LDL', 'LDL-C', 'LDL Cholesterol', 'LDL Cholesterol (calc)', 'LDL Cholesterol (calculated)', 'LDL Chol Calc', 'Low Density Lipoprotein'],
  hdl: ['HDL', 'HDL-C', 'HDL Cholesterol', 'High Density Lipoprotein'],
  total_cholesterol: ['Total Cholesterol', 'TC', 'Cholesterol Total', 'Cholesterol', 'Cholesterol, Total', 'Total Chol'],
  triglycerides: ['Triglycerides', 'TG', 'Trigs', 'Triglyceride'],
  hba1c: ['HbA1c', 'Hemoglobin A1c', 'Glycated Hemoglobin', 'A1C', 'Glycated Haemoglobin', 'Haemoglobin A1c'],
  creatinine: ['Creatinine', 'Creat', 'Cr', 'Serum Creatinine'],
  apob: ['ApoB', 'Apolipoprotein B', 'Apo B'],
  psa: ['PSA', 'Prostate Specific Antigen', 'Prostate-Specific Antigen'],
  lpa: ['Lp(a)', 'Lipoprotein(a)', 'Lipoprotein little a', 'Lipoprotein (a)'],
  systolic_bp: ['Systolic Blood Pressure', 'Systolic BP', 'SBP'],
  diastolic_bp: ['Diastolic Blood Pressure', 'Diastolic BP', 'DBP'],
  weight: ['Weight', 'Body Weight'],
  waist: ['Waist', 'Waist Circumference'],
  height: ['Height'],
};

const RESOLVER_ONLY_ALIASES: Partial<Record<MetricType, string[]>> = {
  ldl: ['LDL-Cholesterol', 'LDL Chol Calc (NIH)', 'Cholesterol (LDL) (calculated)'],
  hdl: ['HDL-Cholesterol', 'Cholesterol (HDL)'],
  hba1c: ['Glycated haemoglobin (HbA1c)'],
  psa: ['PSA, Total', 'Prostate Specific Ag'],
};

const CORE_NAME_INDEX = new Map<string, MetricType>();
for (const metric of Object.keys(CORE_METRIC_ALIASES) as MetricType[]) {
  CORE_NAME_INDEX.set(foldName(metric), metric);
  for (const alias of [...CORE_METRIC_ALIASES[metric], ...(RESOLVER_ONLY_ALIASES[metric] ?? [])]) CORE_NAME_INDEX.set(foldName(alias), metric);
}

// Loose matching must reject names shared by core metrics or found in the catalogue.
const CORE_LOOSE_INDEX: ReadonlyMap<string, MetricType | null> = (() => {
  const byLoose = new Map<string, MetricType | null>();
  for (const [folded, metric] of CORE_NAME_INDEX) {
    const loose = looseFold(folded);
    const seen = byLoose.get(loose);
    byLoose.set(loose, isLooseCatalogueName(loose) || (seen !== undefined && seen !== metric) ? null : metric);
  }
  return byLoose;
})();

/** Ratios and "Cr" (which may be chromium) stay out of the loose pass. */
function notLoose(name: string): boolean {
  return name.includes('/') || /:\s*\S/.test(name.trim()) || looseFold(name) === 'cr';
}

// Never match substrings. "Non-HDL Cholesterol" and "Chol/HDL ratio" must never resolve to HDL.
export function resolveCoreMetricName(name: string): MetricType | null {
  const exact = CORE_NAME_INDEX.get(foldName(name));
  if (exact || notLoose(name) || resolveLabCatalogEntry(name)) return exact ?? null;
  return CORE_LOOSE_INDEX.get(looseFold(name)) ?? null;
}

export type ResolvedName = { kind: 'core'; metric: MetricType } | { kind: 'lab'; key: string; entry: LabCatalogEntry } | null;

export function resolveName(name: string): ResolvedName {
  const core = resolveCoreMetricName(name);
  if (core) return { kind: 'core', metric: core };
  const entry = resolveLabCatalogEntry(name);
  return entry ? { kind: 'lab', key: entry.key, entry } : null;
}

/** `units` lists every accepted unit, with the stored unit first. */
export interface LabSearchMatch { name: string; key: string; kind: 'core' | 'catalogue'; units: string[] }

const SEARCHABLE: ReadonlyArray<LabSearchMatch & { names: string[]; folded: string }> = [
  ...BLOOD_KEYS.map((metric) => {
    const units = metric === 'lpa' ? [...LPA_UNITS] : [...new Set([getDisplayLabel(metric, 'si'), getDisplayLabel(metric, 'conventional')])];
    return { name: METRIC_LABELS[metric], key: metric, kind: 'core' as const, units, names: [metric, METRIC_LABELS[metric], ...CORE_METRIC_ALIASES[metric]] };
  }),
  ...LAB_CATALOG.map((entry) => ({
    name: entry.label, key: entry.key, kind: 'catalogue' as const, units: [...new Set(acceptedLabUnits(entry).map((unit) => normalizeLabUnit(unit)))], names: [entry.key, entry.label, ...entry.aliases],
  })),
].map((test) => ({ ...test, names: [...new Set(test.names.map(looseFold))], folded: looseFold(test.name) }));

export function labSearch(text: string, limit = 20): LabSearchMatch[] {
  // Search only: never an alias, so no stored row moves slot.
  const typed = looseFold(text).replace(/\bvit\b\.?/g, 'vitamin');
  if (!typed) return [];
  const resolved = resolveName(text);
  const exactKey = resolved?.kind === 'core' ? resolved.metric : resolved?.key;
  const inside = typed.length >= 4;
  const rank = (name: string) => (name === typed ? 0 : name.startsWith(typed) ? 1 : name.split(' ').some((w) => w.startsWith(typed)) ? 2 : inside && name.includes(typed) ? 3 : 4);
  return SEARCHABLE
    .map(({ names, folded, ...test }) => ({ test, rank: test.key === exactKey ? -1 : Math.min(...names.map(rank)), label: rank(folded) }))
    .filter((m) => m.rank < 4)
    .sort((a, b) => a.rank - b.rank || a.label - b.label || a.test.name.length - b.test.name.length || compareLabels(a.test.name, b.test.name))
    .slice(0, limit)
    .map(({ test }) => test);
}

// Count values and creatinine units must use the same flag grammar.
const FLAG = String.raw`(?:HH|LL|H|L|\*|↑|↓)`;
export const VALUE_FLAG = String.raw`[(\[]?\s*${FLAG}\s*[)\]]?`;
/** A bare letter flag needs a leading space, or "mmol/L" would lose its L. */
const TRAILING_UNIT_FLAG = new RegExp(String.raw`(?:\s+${VALUE_FLAG}|\s*[(\[]\s*${FLAG}\s*[)\]]|\s*[*↑↓])$`, 'i');

// Keep creatinine cleanup in the extractor so `lookupUnit` stays exact.
// Never strip bracketed words, so "mg/dL (urine)" stays unknown.
export function cleanedCreatinineUnit(unit: string): string {
  return unit.trim().replace(TRAILING_UNIT_FLAG, '').replace(/mol\/I$/, 'mol/L').replace(/^mg\s*%$/i, 'mg/dL').replace(/^mcmol\//i, 'µmol/');
}

export function readPrintedUnit(metric: MetricType, value: number, unit: string) {
  return reportedToCanonical(metric, value, unit)
    ?? (metric === 'creatinine' ? reportedToCanonical(metric, value, cleanedCreatinineUnit(unit)) : null);
}

/** Folded urine/ratio creatinine units. Omit mmol/L, which serum creatinine also uses. */
const URINE_OR_RATIO_UNITS = new Set(['mg/mmol', 'g/mol', 'mg/g', 'mg/mg', 'g/g', 'mg/24h', 'mmol/24h', 'ml/min']);
/** Mass or amount denominator only: "µmol/L creatinine" is not a ratio. */
const PER_CREATININE = /\/\s*[mµu]?(?:g|mol)\s*(?:creat(?:inine)?|cr)(?![a-z])/i;

// No lookbehind in the BYOK browser bundle.
// Never match "U/L", "IU", "mU/L", "(uric)" or "(uncorrected)".
export const URINE_MARKER = /(?:^|[^a-z])(?:urin(?:e|a|ary)?|orina|harn|moczu)(?![a-z])|(?:^|[^a-z])u-(?:creat|cr)|[\s,]u$|[(\[]\s*u\s*[)\]]/i;
// German "Speichel" can start a compound such as "Speichelcortisol".
export const SALIVA_MARKER = /(?:^|[^a-zà-ž])(?:(?:saliva(?:ry|l|re)?|salive|salivaire|ślin(?:a|y|ie|owy|owa|owe|owego))(?![a-zà-ž])|speichel)/i;
export const isUrineOrRatioUnit = (unit: string) => URINE_MARKER.test(unit.trim()) || PER_CREATININE.test(unit) || URINE_OR_RATIO_UNITS.has(cleanedCreatinineUnit(unit).toLowerCase().replace(/\s+/g, ''));

export function creatinineRefusal(unit: string): string {
  if (!unit) return 'No unit was printed.';
  return isUrineOrRatioUnit(unit)
    ? 'This unit is usually a urine result.'
    : 'This unit could not be read as a blood creatinine.';
}

/** Creatinine in µmol/L. Dr Brad's display-prompt threshold, not a clinical threshold. */
const CREATININE_ASK_ABOVE = 500;

export function resolveUnit(metric: MetricType, unitStr: string, value: number): {
  valueSI: number;
  system: UnitSystem;
  confident: boolean;
  /** The unit is unknown and the value fits both scales, so no guess is safe. */
  fitsBoth?: true;
} {
  const reported = readPrintedUnit(metric, value, unitStr);
  if (reported) return { ...reported, confident: true };

  const siRange = getDisplayRange(metric, 'si');
  const convRange = getDisplayRange(metric, 'conventional');
  const fitsInSI = rangeFault(siRange, value) === null;
  const fitsInConv = rangeFault(convRange, value) === null;

  if (fitsInSI && !fitsInConv) {
    return { valueSI: value, system: 'si', confident: false };
  }
  if (fitsInConv && !fitsInSI) {
    return { valueSI: toCanonicalValue(metric, value, 'conventional'), system: 'conventional', confident: false };
  }
  return { valueSI: value, system: 'si', confident: false, ...(fitsInSI && fitsInConv ? { fitsBoth: true as const } : null) };
}

export function resolveLabValues(rawValues: Array<{ metric: string; value: number; unit: string; confidence: 'high' | 'medium' | 'low'; question?: string | undefined; recordedAt?: string | undefined; printedMonth?: string | undefined; printedName?: string | undefined; comparator?: Comparator | undefined }>): ExtractedValue[] {
  const values: ExtractedValue[] = [];
  for (const v of rawValues) {
    if (!VALID_METRICS.includes(v.metric as MetricType)) continue;
    const metric = v.metric as MetricType;
    const { valueSI, system, confident, fitsBoth } = resolveUnit(metric, v.unit, v.value);
    const asks = [
      !confident && `${v.unit ? `Unit "${v.unit}" was inferred` : 'No unit was printed, so the unit was inferred'} — please verify this value`,
      metric === 'creatinine' && valueSI > CREATININE_ASK_ABOVE && 'Was this a blood test?',
    ].filter(Boolean);
    const question = asks.length ? [v.question?.trim().replace(/[^.?!]$/, '$&.'), ...asks].filter(Boolean).join(' ') : v.question;
    values.push({
      metric: v.metric,
      valueSI,
      displayValue: v.value,
      displayUnit: v.unit,
      displaySystem: system,
      // A limit may be the lab's target. Flag it and any question for review before saving.
      // A guessed unit must stay low confidence if the value fits both scales.
      confidence: fitsBoth ? 'low' : (question || v.comparator) && v.confidence === 'high' ? 'medium' : v.confidence,
      question,
      ...(v.recordedAt ? { recordedAt: v.recordedAt } : null),
      ...(v.printedMonth ? { printedMonth: v.printedMonth } : null),
      ...(v.printedName ? { printedName: v.printedName } : null),
      ...(!confident ? { unitGuessed: true as const } : null),
      ...comparatorOf(v),
    });
  }
  return values;
}

