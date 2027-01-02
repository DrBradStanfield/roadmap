import { UNIT_DEFS, toCanonicalValue, fromCanonicalValue, type MetricType, type UnitSystem } from './units';

function normaliseUnit(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/µ|μ/g, 'u') // micro sign and Greek mu
    .replace(/\s+/g, '');
}

export function doseUnitOf(unit: string): 'mg' | 'mg/period' | 'mcg' | null {
  const u = normaliseUnit(unit);
  if (['mg/week', 'mg/day', 'mgweekly', 'mgonceweekly', 'mgdaily'].includes(u)) return 'mg/period';
  return ['mg', 'milligram', 'milligrams'].includes(u) ? 'mg' : ['mcg', 'ug', 'microgram', 'micrograms'].includes(u) ? 'mcg' : null;
}

export interface UnitAlias {
  system: UnitSystem;
  /** Multiply the printed number by this to put it in the system's own label. Absent: 1. */
  scale?: number;
}

const SI: UnitAlias = { system: 'si' };
const CONVENTIONAL: UnitAlias = { system: 'conventional' };

// Keep alias keys normalised with `normaliseUnit`.
// Lp(a)'s mass-to-molar factor is a population average. Keep the printed value and unit too.
export const UNIT_ALIASES: Partial<Record<MetricType, Record<string, UnitAlias>>> = {
  creatinine: { 'umol/l': SI, 'micromol/l': SI },
  weight: { lb: CONVENTIONAL, pound: CONVENTIONAL, pounds: CONVENTIONAL },
  hba1c: { 'mmol/mol': SI, '%': CONVENTIONAL },
  // NZ/AU labs print µg/L, the same number as ng/mL.
  psa: { 'ug/l': SI },
  apob: { 'mg/dl': CONVENTIONAL, 'mg/l': { system: 'si', scale: 0.001 } },
  // NZ/AU/UK labs report Lp(a) in mg/L, US labs in mg/dL.
  lpa: { 'mg/l': { system: 'conventional', scale: 0.1 } },
  systolic_bp: { mmhg: SI },
  diastolic_bp: { mmhg: SI },
};

export function lookupUnit(metric: MetricType, statedUnit: string): UnitAlias | null {
  const def = UNIT_DEFS[metric];
  const wanted = normaliseUnit(statedUnit);
  if (normaliseUnit(def.label.si) === wanted) return SI;
  if (normaliseUnit(def.label.conventional) === wanted) return CONVENTIONAL;
  const aliases = UNIT_ALIASES[metric];
  // Own keys only: "__proto__" or "constructor" must not read as a unit.
  if (!aliases || !Object.prototype.hasOwnProperty.call(aliases, wanted)) return null;
  const alias = aliases[wanted];
  if (!alias) throw new Error('Unit alias needs a definition');
  return alias;
}

// How people write these units by hand. Imports keep to the tables above.
const BY_HAND = {
  kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg', '#': 'lbs',
  cms: 'cm', centimeter: 'cm', centimetre: 'cm', centimeters: 'cm', centimetres: 'cm', inch: 'in', inches: 'in', '"': 'in', '″': 'in', '”': 'in',
};

function handUnit(unit: string): unit is keyof typeof BY_HAND {
  return Object.prototype.hasOwnProperty.call(BY_HAND, unit);
}

export function sameMetricUnit(metric: MetricType, a: string, b: string): boolean {
  const written = normaliseUnit(b).replace(/\.$/, '');
  const [own, other] = [lookupUnit(metric, a), lookupUnit(metric, handUnit(written) ? BY_HAND[written] : written)];
  return !!own && own.system === other?.system && (own.scale ?? 1) === (other.scale ?? 1);
}

export function reportedToCanonical(metric: MetricType, value: number, statedUnit: string): { valueSI: number; system: UnitSystem } | null {
  const alias = lookupUnit(metric, statedUnit);
  if (!alias) return null;
  return { valueSI: toCanonicalValue(metric, value * (alias.scale ?? 1), alias.system), system: alias.system };
}

export function canonicalToReported(metric: MetricType, valueSI: number, statedUnit: string): number | null {
  const alias = lookupUnit(metric, statedUnit);
  // × 1/scale, not ÷ scale: 300 ÷ 0.1 is 2999.9999999999995.
  return alias && fromCanonicalValue(metric, valueSI, alias.system) * (1 / (alias.scale ?? 1));
}

// SI display floors for likely unit swaps, not clinical ranges.
// An SI number under a conventional label can pass the positive-value check.
export const UNIT_SWAP_FLOORS: Partial<Record<MetricType, number>> = {
  ldl: 0.3, total_cholesterol: 0.3, hdl: 0.3, triglycerides: 0.3, apob: 0.1, lpa: 0.5, // Lp(a) 0.5 nmol/L ≈ 0.2 mg/dL
};
// Below 20 mmol/mol for HbA1c or 20 µmol/L for creatinine, suspect % or mg/dL under the SI label.
const SI_ASK_UNIT_BELOW: Partial<Record<MetricType, number>> = { hba1c: 20, creatinine: 20 };
// Ask about the unit before accepting the result.
export const askUnit = (metric: MetricType, r: { valueSI: number; system: UnitSystem }) =>
  r.valueSI < (UNIT_SWAP_FLOORS[metric] ?? -Infinity) || (r.system === 'si' && r.valueSI < (SI_ASK_UNIT_BELOW[metric] ?? -Infinity));

// Typed cells ask only about a possible SI number under the mg/dL label.
// A file can also have a conventional number under an SI label.
export function unitSwapQuestion(metric: MetricType, value: number, unit: string, source: 'typed' | 'file' = 'typed'): string | null {
  if (source === 'typed' && unit !== 'mg/dL') return null;
  const reported = reportedToCanonical(metric, value, unit);
  if (!reported || !askUnit(metric, reported)) return null;
  const { valueSI, system } = reported;
  const { label } = UNIT_DEFS[metric];
  const other = system === 'si' ? label.conventional : label.si;
  const reads = valueSI < (UNIT_SWAP_FLOORS[metric] ?? -Infinity)
    ? `is ${valueSI.toFixed(2)} ${label.si}, below any usual result`
    : `is below any usual result in ${unit}`;
  return `${value} ${unit} ${reads}; was the printed unit ${other}?`;
}
