/** Printed unit spellings and how a reported number reads into the record (moved from units.ts). */
import { UNIT_DEFS, toCanonicalValue, fromCanonicalValue, type MetricType, type UnitSystem } from './units';

/** Normalise a unit string for comparison: lowercase, strip spaces + micro sign variants. */
function normaliseUnit(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/µ|μ/g, 'u') // micro sign + Greek mu → 'u' (µmol/L → umol/l)
    .replace(/\s+/g, '');
}

/** A dose unit as mg ("MG", "milligrams"), mg per week or day ("mg/week", "mg daily"), or micrograms ("mcg", "µg",
 *  "ug", "micrograms"), folded as above, or null for any other unit (US-67 AC2b). */
export function doseUnitOf(unit: string): 'mg' | 'mg/period' | 'mcg' | null {
  const u = normaliseUnit(unit);
  if (['mg/week', 'mg/day', 'mgweekly', 'mgdaily'].includes(u)) return 'mg/period';
  return ['mg', 'milligram', 'milligrams'].includes(u) ? 'mg' : ['mcg', 'ug', 'microgram', 'micrograms'].includes(u) ? 'mcg' : null;
}

/**
 * A unit spelling a report may print, and how to read the number under it:
 * which of the metric's two systems it belongs to, and `scale` when the
 * printed unit is a multiple of that system's label (Lp(a) in mg/L is a
 * tenth of mg/dL; ApoB in mg/L is a thousandth of g/L).
 */
export interface UnitAlias {
  system: UnitSystem;
  /** Multiply the printed number by this to put it in the system's own label. Absent: 1. */
  scale?: number;
}

const SI: UnitAlias = { system: 'si' };
const CONVENTIONAL: UnitAlias = { system: 'conventional' };

/**
 * THE unit table — every spelling of a core metric's unit any writer accepts,
 * keyed by `normaliseUnit`. The two labels of every metric are in it by
 * construction; the aliases are the spellings lab reports print. One table so
 * the website's extractor, the connector's `file_results`, `add_measurement`
 * and the chatbot cannot accept different spellings of the same unit (US-36
 * AC4). The Lp(a) mass→molar factor behind `conventional` is a population
 * average (see `UNIT_DEFS.lpa`), so a candidate built from it keeps the
 * printed value and unit beside the converted one.
 */
export const UNIT_ALIASES: Partial<Record<MetricType, Record<string, UnitAlias>>> = {
  creatinine: { 'umol/l': SI, 'micromol/l': SI },
  // Scales print "lbs"; people and their notes write "lb" and "pounds".
  weight: { lb: CONVENTIONAL, pound: CONVENTIONAL, pounds: CONVENTIONAL },
  hba1c: { 'mmol/mol': SI, '%': CONVENTIONAL },
  // PSA — NZ/AU labs print µg/L, the same number as ng/mL.
  psa: { 'ug/l': SI },
  apob: { 'mg/dl': CONVENTIONAL, 'mg/l': { system: 'si', scale: 0.001 } },
  // Lp(a) — US labs report in mg/dL (the label), NZ/AU/UK labs in mg/L; guidelines prefer nmol/L.
  lpa: { 'mg/l': { system: 'conventional', scale: 0.1 } },
  systolic_bp: { mmhg: SI },
  diastolic_bp: { mmhg: SI },
};

/** How a printed unit is read for a metric, or null when no writer accepts that spelling. Never guesses from the number. */
export function lookupUnit(metric: MetricType, statedUnit: string): UnitAlias | null {
  const def = UNIT_DEFS[metric];
  const wanted = normaliseUnit(statedUnit);
  if (normaliseUnit(def.label.si) === wanted) return SI;
  if (normaliseUnit(def.label.conventional) === wanted) return CONVENTIONAL;
  const aliases = UNIT_ALIASES[metric];
  // Own keys only: "__proto__" or "constructor" must not read as a unit.
  return aliases && Object.prototype.hasOwnProperty.call(aliases, wanted) ? aliases[wanted] : null;
}

/** A printed number under a printed unit, as the record stores it (SI canonical) and which system it was printed in; null when the unit is not one this metric is measured in. */
export function reportedToCanonical(metric: MetricType, value: number, statedUnit: string): { valueSI: number; system: UnitSystem } | null {
  const alias = lookupUnit(metric, statedUnit);
  if (!alias) return null;
  return { valueSI: toCanonicalValue(metric, value * (alias.scale ?? 1), alias.system), system: alias.system };
}

/** A stored (SI canonical) value in a printed unit, the inverse of `reportedToCanonical`; null when the metric is not measured in that unit. */
export function canonicalToReported(metric: MetricType, valueSI: number, statedUnit: string): number | null {
  const alias = lookupUnit(metric, statedUnit);
  // × 1/scale, not ÷ scale: 300 ÷ 0.1 is 2999.9999999999995.
  return alias && fromCanonicalValue(metric, valueSI, alias.system) * (1 / (alias.scale ?? 1));
}

/**
 * Below these canonical values a core result is not a result but a unit
 * swap: an SI number sent under the conventional label (LDL "3.4 mg/dL" is
 * 0.09 mmol/L). `healthInputSchema` only asks these to be above 0, so the range
 * check passes them; a writer that offers candidates marks such a value low
 * confidence with a question instead (US-36 AC4). Not a clinical range —
 * a display floor, one decimal of the SI label — and not in the three-file
 * sync. HbA1c and creatinine have real range floors; their swap is the SI band below.
 */
export const UNIT_SWAP_FLOORS: Partial<Record<MetricType, number>> = {
  ldl: 0.3, total_cholesterol: 0.3, hdl: 0.3, triglycerides: 0.3, apob: 0.1, lpa: 0.5, // Lp(a) 0.5 nmol/L ≈ 0.2 mg/dL
};
/** HbA1c and creatinine under 20 in their SI unit (mmol/mol, µmol/L): likely a % or mg/dL number under the SI label (US-15 AC33). */
const SI_ASK_UNIT_BELOW: Partial<Record<MetricType, number>> = { hba1c: 20, creatinine: 20 };
/** A converted value that is a unit to ask about, not a result: under the floors above, or in the SI band.
 *  run_roadmap refuses it, a proposed form edit holding it is not proposed (US-67 AC2a), file_results offers it low with a question (US-36 AC4a). */
export const askUnit = (metric: MetricType, r: { valueSI: number; system: UnitSystem }) =>
  r.valueSI < (UNIT_SWAP_FLOORS[metric] ?? -Infinity) || (r.system === 'si' && r.valueSI < (SI_ASK_UNIT_BELOW[metric] ?? -Infinity));
