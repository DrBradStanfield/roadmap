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

// Height is stored on the profile. For unit conversions use FIELD_METRIC_MAP.
export const MEASURED_FIELD_METRIC: Record<string, MetricType> = {
  weightKg: 'weight',
  waistCm: 'waist',
  hba1c: 'hba1c',
  ldlC: 'ldl',
  totalCholesterol: 'total_cholesterol',
  hdlC: 'hdl',
  triglycerides: 'triglycerides',
  systolicBp: 'systolic_bp',
  diastolicBp: 'diastolic_bp',
  apoB: 'apob',
  creatinine: 'creatinine',
  psa: 'psa',
  lpa: 'lpa',
};

export const FIELD_METRIC_MAP: Record<string, MetricType> = { heightCm: 'height', ...MEASURED_FIELD_METRIC };

/** SI = metric + mmol/L (NZ, UK, AU, EU). Conventional = imperial + mg/dL (US). */
export const UNIT_SYSTEMS = ['si', 'conventional'] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

export function unitSystemOf(profile: { unitSystem?: unknown }): UnitSystem {
  return (UNIT_SYSTEMS as readonly unknown[]).includes(profile.unitSystem) ? (profile.unitSystem as UnitSystem) : 'si';
}

// The database and HealthInputs store values in canonical SI units.
export interface UnitDef {
  canonical: string;
  label: Record<UnitSystem, string>;
  toCanonical: Record<UnitSystem, (v: number) => number>;
  fromCanonical: Record<UnitSystem, (v: number) => number>;
  validationRange: Record<UnitSystem, ValidationRange>; // In each system's display units.
  decimalPlaces: Record<UnitSystem, number>;
}

const LBS_PER_KG = 2.20462;
export const CM_PER_INCH = 2.54;

const CHOLESTEROL_FACTOR = 38.67; // mg/dL per mmol/L
const TRIGLYCERIDES_FACTOR = 88.57; // mg/dL per mmol/L

const APOB_FACTOR = 100; // mg/dL per g/L
export const CREATININE_FACTOR = 88.4; // µmol/L per mg/dL
// 2.5 is the interim factor EAS 2022 itself uses; it recommends no standard one (Kronenberg et al., Eur Heart J 2022).
// ~2.0–2.5 by apo(a) isoform size (Marcovina & Albers, J Lipid Res 2016;57:526).
const LPA_FACTOR = 2.5; // nmol/L per mg/dL

// NGSP % ↔ IFCC mmol/mol
function hba1cNgspToIfcc(ngsp: number): number {
  return (ngsp - 2.152) / 0.09148;
}
function hba1cIfccToNgsp(ifcc: number): number {
  return 0.09148 * ifcc + 2.152;
}

const identity = (v: number) => v;

export type ValidationRange = { min: number; max: number; minExclusive?: true };

// Set minExclusive in floor so both systems agree.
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
      conventional: { min: 20, max: 98 },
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
      conventional: { min: 44, max: 661 },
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
      conventional: { min: 16, max: 79 },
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
      si: { min: 9, max: 195 },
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
      si: { min: 10, max: 2650 },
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
      conventional: (v) => v * LPA_FACTOR,
    },
    fromCanonical: {
      si: identity,
      conventional: (v) => v / LPA_FACTOR,
    },
    // EAS 2022 pairs 300 mg/dL with 750 nmol/L.
    validationRange: {
      si: { min: 0, max: 750 },
      conventional: { min: 0, max: 750 / LPA_FACTOR },
    },
    // Rounded to whole mg/dL, 74 nmol/L looks like the 30 mg/dL cut-point.
    decimalPlaces: { si: 0, conventional: 1 },
  },
};

export function toCanonicalValue(
  metric: MetricType,
  displayValue: number,
  system: UnitSystem,
): number {
  return UNIT_DEFS[metric].toCanonical[system](displayValue);
}

export function fromCanonicalValue(
  metric: MetricType,
  canonicalValue: number,
  system: UnitSystem,
): number {
  return UNIT_DEFS[metric].fromCanonical[system](canonicalValue);
}

export function rangeFault(range: ValidationRange, n: number): 'below' | 'above' | null {
  if (range.minExclusive ? n <= range.min : n < range.min) return 'below';
  return n > range.max ? 'above' : null;
}

// Publish the stored units with every agent-facing read.
export const CANONICAL_UNITS: Readonly<Record<MetricType, string>> = Object.fromEntries(
  Object.entries(UNIT_DEFS).map(([metric, def]) => [metric, def.canonical]),
) as Record<MetricType, string>;

export { detectUnitSystem } from './units-locale';

/** mmol/mol (IFCC) */
export const HBA1C_THRESHOLDS = {
  prediabetes: hba1cNgspToIfcc(5.7),
  diabetes: hba1cNgspToIfcc(6.5),
} as const;

// On treatment, in g/L for ApoB and mmol/L for LDL and non-HDL.
export const LIPID_TREATMENT_TARGETS = {
  apobGl: 0.5,
  ldlMmol: 1.4,
  nonHdlMmol: 1.6,
} as const;

/** mmol/L. Optimal only below the plan's target. */
export const LDL_THRESHOLDS = {
  optimal: LIPID_TREATMENT_TARGETS.ldlMmol,
  borderline: 130 / CHOLESTEROL_FACTOR,
  high: 160 / CHOLESTEROL_FACTOR,
  veryHigh: 190 / CHOLESTEROL_FACTOR,
} as const;

/** mmol/L */
export const TOTAL_CHOLESTEROL_THRESHOLDS = {
  borderline: 200 / CHOLESTEROL_FACTOR,
  high: 240 / CHOLESTEROL_FACTOR,
} as const;

// mmol/L. Optimal only below the plan's target.
// Borderline and higher use LDL thresholds plus 30 mg/dL for VLDL.
export const NON_HDL_THRESHOLDS = {
  optimal: LIPID_TREATMENT_TARGETS.nonHdlMmol,
  borderline: 160 / CHOLESTEROL_FACTOR,
  high: 190 / CHOLESTEROL_FACTOR,
  veryHigh: 220 / CHOLESTEROL_FACTOR,
} as const;

/** mmol/L */
export const HDL_THRESHOLDS = {
  lowMale: 40 / CHOLESTEROL_FACTOR,
  lowFemale: 50 / CHOLESTEROL_FACTOR,
} as const;

/** mmol/L. Warn between bands. No sex on record, no colour. */
export const HDL_GRID_BANDS = {
  male: { okFrom: HDL_THRESHOLDS.lowMale, badBelow: HDL_THRESHOLDS.lowMale },
  female: { okFrom: HDL_THRESHOLDS.lowFemale, badBelow: HDL_THRESHOLDS.lowMale },
} as const;

// µmol/L. Warn above the reference ceiling, bad from 1.3 × it. No sex on record, no colour.
// No formal threshold. eGFR is the clinical gate.
export const CREATININE_GRID_BANDS = {
  male: { okMax: 110, badFrom: 110 * 1.3 },
  female: { okMax: 90, badFrom: 90 * 1.3 },
} as const;

/** mmol/L */
export const TRIGLYCERIDES_THRESHOLDS = {
  borderline: 150 / TRIGLYCERIDES_FACTOR,
  high: 200 / TRIGLYCERIDES_FACTOR,
  veryHigh: 500 / TRIGLYCERIDES_FACTOR,
} as const;

/** mmHg */
export const BP_THRESHOLDS = {
  elevatedSys: 120,
  stage1Sys: 130,
  stage1Dia: 80,
  stage2Sys: 140,
  stage2Dia: 90,
  crisisSys: 180,
  crisisDia: 120,
} as const;

// The crisis card and the order of a day's values both ask this.
export const isBpCrisis = (sys: number, dia: number): boolean => sys >= BP_THRESHOLDS.crisisSys || dia >= BP_THRESHOLDS.crisisDia;

/** mL/min/1.73m² */
export const EGFR_THRESHOLDS = {
  normal: 70,
  lowNormal: 60, // 60 to below 70, no CKD without markers.
  mildlyDecreased: 45, // G3a, mildly to moderately decreased
  moderatelyDecreased: 30, // G3b, moderately to severely decreased
  severelyDecreased: 15, // G4
} as const;

/** mmol/L. Dr Brad's rule (2026-12-31): from here up the plan gives no potassium advice. */
export const HIGH_POTASSIUM = 5.5;

/** g/L */
export const APOB_THRESHOLDS = {
  borderline: 50 / APOB_FACTOR,
  high: 70 / APOB_FACTOR,
  veryHigh: 100 / APOB_FACTOR,
} as const;

/** g/L. 2018 AHA/ACC cholesterol guideline, Table 6 (≥130 mg/dL). */
export const APOB_RISK_ENHANCING = 130 / APOB_FACTOR;

export function waistToHeightRatio(waistCm: number, heightCm: number): number {
  return Math.round((waistCm / heightCm) * 100) / 100;
}

const WHTR_ELEVATED = 0.5;

// The plan and vitals matrix grade the ratio rounded to two decimal places.
export function isWaistToHeightElevated(ratio: number): boolean {
  return ratio >= WHTR_ELEVATED;
}

export const WHTR_TARGET = `Normal <${WHTR_ELEVATED}`;

/** Waist in cm where the rounded ratio reaches 0.50 (0.495 rounds to 0.50). */
export function elevatedWaistFromCm(heightCm: number): number {
  return 0.495 * heightCm;
}

// The plan targets systolic pressure below this value in mmHg (SPRINT, ESPRIT).
// The diastolic target is 80 at any age.
export function bpTargetFor(age: number | undefined): number {
  return age !== undefined && age >= 65 ? 130 : 120;
}

export const PSA_LINES = { under70: 3.0, from70: 6.5, splitAge: 70 } as const;

// For mg/L, use 0.25 nmol/L per mg/L. The mg/dL factor would store readings 10× high.
export const LPA_UNITS = ['nmol/L', 'mg/dL', 'mg/L'] as const;
export type LpaUnit = (typeof LPA_UNITS)[number];

// EAS 2022 pairs 30 mg/dL with 75 nmol/L and 50 mg/dL with 125 nmol/L.
// ACC/AHA risk enhancer ≥50 mg/dL ≈ ≥125 nmol/L.
export const LPA_THRESHOLDS = {
  normal: 75,
  elevated: 125,
} as const;
