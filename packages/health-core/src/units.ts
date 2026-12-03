/**
 * Unit system definitions, conversions, and locale detection.
 *
 * All values in the database and in HealthInputs are stored in SI canonical
 * units. This module converts between SI and conventional (US) display units.
 *
 * Canonical units:
 *   height/waist: cm       | weight: kg          | BP: mmHg (universal)
 *   HbA1c: mmol/mol (IFCC) | lipids: mmol/L
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MetricType =
  | 'height'
  | 'weight'
  | 'waist'
  | 'hba1c'
  | 'ldl'
  | 'hdl'
  | 'triglycerides'
  | 'total_cholesterol'
  | 'systolic_bp'
  | 'diastolic_bp'
  | 'apob'
  | 'creatinine'
  | 'psa'
  | 'lpa';

/** SI = metric + mmol/L (NZ, UK, AU, EU). Conventional = imperial + mg/dL (US). */
export const UNIT_SYSTEMS = ['si', 'conventional'] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

/** The record's unit system, read by the same rule as every reader (US-65): a
 *  value this build does not know reads as absent, so as the default 'si'. */
export function unitSystemOf(profile: { unitSystem?: unknown }): UnitSystem {
  return (UNIT_SYSTEMS as readonly unknown[]).includes(profile.unitSystem) ? (profile.unitSystem as UnitSystem) : 'si';
}

export interface UnitDef {
  /** Label of the canonical (stored) unit, e.g. "mmol/L" */
  canonical: string;
  /** Display label per unit system */
  label: Record<UnitSystem, string>;
  /** Convert a display-unit value to the canonical unit */
  toCanonical: Record<UnitSystem, (v: number) => number>;
  /** Convert a canonical value to the display unit */
  fromCanonical: Record<UnitSystem, (v: number) => number>;
  /** Valid input range expressed in each unit system's display units */
  validationRange: Record<UnitSystem, ValidationRange>;
  /** Number of decimal places to round to for display */
  decimalPlaces: Record<UnitSystem, number>;
}

// ---------------------------------------------------------------------------
// Conversion constants
// ---------------------------------------------------------------------------

const LBS_PER_KG = 2.20462;
export const CM_PER_INCH = 2.54;

// Lipid molecular-weight factors (mg/dL ↔ mmol/L)
const CHOLESTEROL_FACTOR = 38.67; // LDL, HDL, total cholesterol
const TRIGLYCERIDES_FACTOR = 88.57;

const APOB_FACTOR = 100; // g/L ↔ mg/dL
export const CREATININE_FACTOR = 88.4; // µmol/L ↔ mg/dL; calculateEGFR reads it too
/**
 * Lp(a) mass → molar: 2.5 nmol/L per mg/dL. US labs print mg/dL (Quest and
 * LabCorp also print nmol/L); NZ/AU/UK labs print mg/L, a scaled alias below
 * (×0.25 per mg/L). 2.5 is the interim factor EAS 2022 itself uses, and the
 * pairing of the cut-points the plan grades against: 30 mg/dL with 75 nmol/L and 50 mg/dL with 125 nmol/L (Kronenberg et
 * al., EAS consensus, Eur Heart J 2022; the ACC/AHA risk enhancer ≥50 mg/dL ≈
 * ≥125 nmol/L), and EAS pairs 300 mg/dL with 750 nmol/L. It also pairs 180
 * mg/dL with 430 nmol/L (≈2.39) and does not recommend a standard conversion
 * factor: 2.5 is its interim one. Approximate: the true factor runs ~2.0–2.5
 * with apo(a) isoform size (Marcovina & Albers, J Lipid Res 2016;57:526),
 * which is why guidelines prefer nmol/L. The field takes all three units
 * (US-05 AC2). Found live: 2.4 per
 * mg/L stored every mg/L reading 10× high (2026-09-07); a US-units field
 * labelled mg/L stored every US mg/dL reading 10× low, and at the old 2.4 an
 * imported US 50 mg/dL graded Borderline (120 nmol/L), not Elevated (2026-10-13).
 */
const LPA_FACTOR = 2.5; // nmol/L per mg/dL

// HbA1c: NGSP % ↔ IFCC mmol/mol
// NGSP = 0.09148 × IFCC + 2.152
// IFCC = (NGSP - 2.152) / 0.09148
function hba1cNgspToIfcc(ngsp: number): number {
  return (ngsp - 2.152) / 0.09148;
}
function hba1cIfccToNgsp(ifcc: number): number {
  return 0.09148 * ifcc + 2.152;
}

// ---------------------------------------------------------------------------
// Identity helpers
// ---------------------------------------------------------------------------

const identity = (v: number) => v;

// ---------------------------------------------------------------------------
// Unit definition factories (reduce boilerplate for common patterns)
// ---------------------------------------------------------------------------

/** A metric's input range. `minExclusive`: the value must be above `min`, never equal to it (US-03 AC7). */
export type ValidationRange = { min: number; max: number; minExclusive?: true };

/** mmol/L ↔ mg/dL conversion using a multiplication factor. `minExclusive`
 *  sets the floor for both systems, so they cannot disagree. */
function makeMmolMgdlUnit(
  factor: number, siRange: ValidationRange, convRange: ValidationRange,
  floor: { minExclusive?: true } = {}, siDp = 1, convDp = 0,
): UnitDef {
  return {
    canonical: 'mmol/L',
    label: { si: 'mmol/L', conventional: 'mg/dL' },
    toCanonical: { si: identity, conventional: (v) => v / factor },
    fromCanonical: { si: identity, conventional: (v) => v * factor },
    validationRange: { si: { ...siRange, ...floor }, conventional: { ...convRange, ...floor } },
    decimalPlaces: { si: siDp, conventional: convDp },
  };
}

/** Same unit in both systems (no conversion needed). */
function makeIdentityUnit(canonical: string, range: ValidationRange, dp: number): UnitDef {
  return {
    canonical,
    label: { si: canonical, conventional: canonical },
    toCanonical: { si: identity, conventional: identity },
    fromCanonical: { si: identity, conventional: identity },
    validationRange: { si: range, conventional: range },
    decimalPlaces: { si: dp, conventional: dp },
  };
}

// ---------------------------------------------------------------------------
// Unit definitions
// ---------------------------------------------------------------------------

export const UNIT_DEFS: Record<MetricType, UnitDef> = {
  height: {
    canonical: 'cm',
    label: { si: 'cm', conventional: 'in' },
    toCanonical: {
      si: identity,
      conventional: (v) => v * CM_PER_INCH,
    },
    fromCanonical: {
      si: identity,
      conventional: (v) => v / CM_PER_INCH,
    },
    validationRange: {
      si: { min: 50, max: 250 },
      conventional: { min: 20, max: 98 }, // ~50-250 cm
    },
    decimalPlaces: { si: 0, conventional: 1 },
  },

  weight: {
    canonical: 'kg',
    label: { si: 'kg', conventional: 'lbs' },
    toCanonical: {
      si: identity,
      conventional: (v) => v / LBS_PER_KG,
    },
    fromCanonical: {
      si: identity,
      conventional: (v) => v * LBS_PER_KG,
    },
    validationRange: {
      si: { min: 20, max: 300 },
      conventional: { min: 44, max: 661 }, // ~20-300 kg
    },
    decimalPlaces: { si: 1, conventional: 0 },
  },

  waist: {
    canonical: 'cm',
    label: { si: 'cm', conventional: 'in' },
    toCanonical: {
      si: identity,
      conventional: (v) => v * CM_PER_INCH,
    },
    fromCanonical: {
      si: identity,
      conventional: (v) => v / CM_PER_INCH,
    },
    validationRange: {
      si: { min: 40, max: 200 },
      conventional: { min: 16, max: 79 }, // ~40-200 cm
    },
    decimalPlaces: { si: 0, conventional: 1 },
  },

  hba1c: {
    canonical: 'mmol/mol',
    label: { si: 'mmol/mol', conventional: '%' },
    toCanonical: {
      si: identity,
      conventional: hba1cNgspToIfcc,
    },
    fromCanonical: {
      si: identity,
      conventional: hba1cIfccToNgsp,
    },
    validationRange: {
      si: { min: 9, max: 195 }, // ~3-20% NGSP
      conventional: { min: 3, max: 20 },
    },
    decimalPlaces: { si: 0, conventional: 1 },
  },

  ldl: makeMmolMgdlUnit(CHOLESTEROL_FACTOR, { min: 0, max: 12.9 }, { min: 0, max: 500 }, { minExclusive: true }),
  hdl: makeMmolMgdlUnit(CHOLESTEROL_FACTOR, { min: 0, max: 5.2 }, { min: 0, max: 200 }, { minExclusive: true }),
  total_cholesterol: makeMmolMgdlUnit(CHOLESTEROL_FACTOR, { min: 0, max: 15 }, { min: 0, max: 580 }, { minExclusive: true }),
  triglycerides: makeMmolMgdlUnit(TRIGLYCERIDES_FACTOR, { min: 0, max: 22.6 }, { min: 0, max: 2000 }, { minExclusive: true }),

  systolic_bp: makeIdentityUnit('mmHg', { min: 60, max: 250 }, 0),
  diastolic_bp: makeIdentityUnit('mmHg', { min: 40, max: 150 }, 0),

  apob: {
    canonical: 'g/L',
    label: { si: 'g/L', conventional: 'mg/dL' },
    toCanonical: {
      si: identity,
      conventional: (v) => v / APOB_FACTOR,
    },
    fromCanonical: {
      si: identity,
      conventional: (v) => v * APOB_FACTOR,
    },
    validationRange: {
      si: { min: 0, max: 3, minExclusive: true },
      conventional: { min: 0, max: 300, minExclusive: true },
    },
    decimalPlaces: { si: 2, conventional: 0 },
  },

  creatinine: {
    canonical: 'µmol/L',
    label: { si: 'µmol/L', conventional: 'mg/dL' },
    toCanonical: {
      si: identity,
      conventional: (v) => v * CREATININE_FACTOR,
    },
    fromCanonical: {
      si: identity,
      conventional: (v) => v / CREATININE_FACTOR,
    },
    validationRange: {
      si: { min: 10, max: 2650 }, // ~0.1-30 mg/dL
      conventional: { min: 0.1, max: 30 },
    },
    decimalPlaces: { si: 0, conventional: 2 },
  },
  psa: makeIdentityUnit('ng/mL', { min: 0, max: 10000 }, 1),
  lpa: {
    canonical: 'nmol/L',
    label: { si: 'nmol/L', conventional: 'mg/dL' },
    toCanonical: {
      si: identity,
      conventional: (v) => v * LPA_FACTOR, // mg/dL → nmol/L
    },
    fromCanonical: {
      si: identity,
      conventional: (v) => v / LPA_FACTOR, // nmol/L → mg/dL
    },
    validationRange: {
      si: { min: 0, max: 750 },                      // nmol/L (EAS 2022: >300 mg/dL ≈ 750 nmol/L)
      conventional: { min: 0, max: 750 / LPA_FACTOR }, // 300 mg/dL: EAS pairs 300 mg/dL with 750 nmol/L
    },
    // mg/dL at 0.1: a whole mg/dL is 2.5 nmol/L, which hid the cut-points
    // (a stored 74, Normal, read "30" beside "<30"; US-05 AC2).
    decimalPlaces: { si: 0, conventional: 1 },
  },
};

// ---------------------------------------------------------------------------
// Conversion helpers
// ---------------------------------------------------------------------------

/** Convert a display-unit value to the canonical (SI) unit for storage. */
export function toCanonicalValue(
  metric: MetricType,
  displayValue: number,
  system: UnitSystem,
): number {
  return UNIT_DEFS[metric].toCanonical[system](displayValue);
}

/** Convert a canonical (SI) value to the display unit. */
export function fromCanonicalValue(
  metric: MetricType,
  canonicalValue: number,
  system: UnitSystem,
): number {
  return UNIT_DEFS[metric].fromCanonical[system](canonicalValue);
}

/** Which end of `range` the value misses, or null when it fits. A
 *  `minExclusive` floor refuses the floor itself (US-03 AC7). */
export function rangeFault(range: ValidationRange, n: number): 'below' | 'above' | null {
  if (range.minExclusive ? n <= range.min : n < range.min) return 'below';
  return n > range.max ? 'above' : null;
}

/**
 * The unit a stored measurement of each metric is in — the SI canonical one,
 * read off the definitions so a new metric joins for free. Every agent-facing
 * read publishes this map, so nobody has to guess what a bare number means.
 */
export const CANONICAL_UNITS: Readonly<Record<MetricType, string>> = Object.fromEntries(
  Object.entries(UNIT_DEFS).map(([metric, def]) => [metric, def.canonical]),
) as Record<MetricType, string>;

// detectUnitSystem moved to units-locale.ts; re-exported for importers of './units'.
export { detectUnitSystem } from './units-locale';

// ---------------------------------------------------------------------------
// Clinical threshold helpers (in SI canonical units)
// ---------------------------------------------------------------------------

/** HbA1c thresholds in mmol/mol (IFCC) */
export const HBA1C_THRESHOLDS = {
  prediabetes: hba1cNgspToIfcc(5.7), // ~38.8 mmol/mol
  diabetes: hba1cNgspToIfcc(6.5),     // ~47.5 mmol/mol
} as const;

/** On-treatment lipid targets (SI canonical units) */
export const LIPID_TREATMENT_TARGETS = {
  apobGl: 0.5,       // g/L (50 mg/dL)
  ldlMmol: 1.4,      // mmol/L (~54 mg/dL)
  nonHdlMmol: 1.6,   // mmol/L (~62 mg/dL)
} as const;

/** LDL thresholds in mmol/L. Optimal only below the plan's target (US-07 AC5). */
export const LDL_THRESHOLDS = {
  optimal: LIPID_TREATMENT_TARGETS.ldlMmol,
  borderline: 130 / CHOLESTEROL_FACTOR,  // ~3.36
  high: 160 / CHOLESTEROL_FACTOR,        // ~4.14
  veryHigh: 190 / CHOLESTEROL_FACTOR,    // ~4.91
} as const;

/** Total cholesterol thresholds in mmol/L */
export const TOTAL_CHOLESTEROL_THRESHOLDS = {
  borderline: 200 / CHOLESTEROL_FACTOR, // ~5.17
  high: 240 / CHOLESTEROL_FACTOR,       // ~6.21
} as const;

/** Non-HDL cholesterol thresholds in mmol/L (LDL thresholds + 30 mg/dL for VLDL).
 *  Optimal only below the plan's target (US-07 AC5). */
export const NON_HDL_THRESHOLDS = {
  optimal: LIPID_TREATMENT_TARGETS.nonHdlMmol,
  borderline: 160 / CHOLESTEROL_FACTOR, // ~4.14
  high: 190 / CHOLESTEROL_FACTOR,       // ~4.91
  veryHigh: 220 / CHOLESTEROL_FACTOR,   // ~5.69
} as const;

/** HDL thresholds in mmol/L */
export const HDL_THRESHOLDS = {
  lowMale: 40 / CHOLESTEROL_FACTOR,   // ~1.03
  lowFemale: 50 / CHOLESTEROL_FACTOR, // ~1.29
} as const;

/** The blood-test grids' HDL colours by sex, mmol/L: ok from `okFrom`, bad
 *  below `badBelow`, warn between. No sex on record: no colour (US-62 AC13). */
export const HDL_GRID_BANDS = {
  male: { okFrom: HDL_THRESHOLDS.lowMale, badBelow: HDL_THRESHOLDS.lowMale },
  female: { okFrom: HDL_THRESHOLDS.lowFemale, badBelow: HDL_THRESHOLDS.lowMale },
} as const;

/** The blood-test grids' creatinine colours by sex, µmol/L: ok up to
 *  `okMax`, bad from `badFrom` (1.3 × the reference ceiling), warn between.
 *  No formal threshold: eGFR is the clinical gate. No sex on record: no
 *  colour (US-62 AC13). */
export const CREATININE_GRID_BANDS = {
  male: { okMax: 110, badFrom: 110 * 1.3 },
  female: { okMax: 90, badFrom: 90 * 1.3 },
} as const;

/** Triglycerides thresholds in mmol/L */
export const TRIGLYCERIDES_THRESHOLDS = {
  borderline: 150 / TRIGLYCERIDES_FACTOR, // ~1.69
  high: 200 / TRIGLYCERIDES_FACTOR,       // ~2.26
  veryHigh: 500 / TRIGLYCERIDES_FACTOR,   // ~5.645
} as const;

/** Blood pressure thresholds (mmHg — same in both systems) */
export const BP_THRESHOLDS = {
  elevatedSys: 120,
  stage1Sys: 130,
  stage1Dia: 80,
  stage2Sys: 140,
  stage2Dia: 90,
  crisisSys: 180,
  crisisDia: 120,
} as const;

/** eGFR thresholds in mL/min/1.73m² */
export const EGFR_THRESHOLDS = {
  normal: 70,              // eGFR 70 and over: normal
  lowNormal: 60,           // eGFR 60-69: low normal (no CKD without markers)
  mildlyDecreased: 45,     // G3a: mildly to moderately decreased
  moderatelyDecreased: 30, // G3b: moderately to severely decreased
  severelyDecreased: 15,   // G4: severely decreased
} as const;

/** ApoB thresholds in g/L */
export const APOB_THRESHOLDS = {
  borderline: 50 / APOB_FACTOR,  // 0.5
  high: 70 / APOB_FACTOR,        // 0.7
  veryHigh: 100 / APOB_FACTOR,   // 1.0
} as const;

/** ApoB risk-enhancing line in g/L: ≥130 mg/dL, 2018 AHA/ACC cholesterol guideline, Table 6. */
export const APOB_RISK_ENHANCING = 130 / APOB_FACTOR; // 1.3

/** The waist-to-height ratio as the plan grades it: to 2 decimal places. */
export function waistToHeightRatio(waistCm: number, heightCm: number): number {
  return Math.round((waistCm / heightCm) * 100) / 100;
}

const WHTR_ELEVATED = 0.5;

/** Central adiposity: the plan's rounded ratio at 0.5 or more. The plan and
 *  the vitals matrix both grade the waist by this (US-06 AC5). */
export function isWaistToHeightElevated(ratio: number): boolean {
  return ratio >= WHTR_ELEVATED;
}

/** The waist-to-height row's target, as the blood-test rows print theirs (US-73 AC7). */
export const WHTR_TARGET = `Normal <${WHTR_ELEVATED}`;

/** The waist, in cm, from which the plan counts the ratio as elevated at this
 *  height: it rounds to 0.50 from 0.495. */
export function elevatedWaistFromCm(heightCm: number): number {
  return 0.495 * heightCm;
}

/** The plan's systolic target in mmHg, by age: under 130 at 65 or older,
 *  otherwise under 120 (SPRINT, ESPRIT). The diastolic target is 80 at any age. */
export function bpTargetFor(age: number | undefined): number {
  return age !== undefined && age >= 65 ? 130 : 120;
}

/** PSA thresholds in ng/mL (same in both unit systems) */
export const PSA_THRESHOLDS = {
  normal: 4.0,  // Raised at 4.0 or above (Brad 2026-11-12)
} as const;

/** The units Lp(a)'s field takes, one control for all three (US-05 AC2): what US, NZ/AU/UK and guideline labs print. */
export const LPA_UNITS = ['nmol/L', 'mg/dL', 'mg/L'] as const;
export type LpaUnit = (typeof LPA_UNITS)[number];

/** Lp(a) thresholds in nmol/L, the canonical unit (30 / 50 mg/dL at LPA_FACTOR) */
export const LPA_THRESHOLDS = {
  normal: 75,     // <75 nmol/L is normal
  elevated: 125,  // ≥125 nmol/L is elevated
} as const;
