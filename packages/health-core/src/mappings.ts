import type { AlcoholAnswer, HealthInputs } from './types';
import { decodeSex, decodeUnitSystem, isAlcoholAnswer, isSex } from './profile-codes';
import { CANONICAL_UNITS, rangeFault, UNIT_DEFS, type MetricType, type ValidationRange } from './units';
import { birthKept } from './validation';
import { datedPsa, type Birth } from './psa-band';
import { comparatorOf, limitOf, withRowValue } from './lab-limits';
import { CORE_BLOOD_UNITS } from './roadmap-file';

// Height is stored on the profile. For unit conversions use FIELD_METRIC_MAP.
const MEASURED_FIELD_METRIC: Record<string, MetricType> = {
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

export const FIELD_TO_METRIC: Record<string, string> = MEASURED_FIELD_METRIC;

export const METRIC_TO_FIELD: Record<string, keyof HealthInputs> = {
  weight: 'weightKg',
  waist: 'waistCm',
  hba1c: 'hba1c',
  ldl: 'ldlC',
  total_cholesterol: 'totalCholesterol',
  hdl: 'hdlC',
  triglycerides: 'triglycerides',
  systolic_bp: 'systolicBp',
  diastolic_bp: 'diastolicBp',
  apob: 'apoB',
  creatinine: 'creatinine',
  psa: 'psa',
  lpa: 'lpa',
};

export const FIELD_METRIC_MAP: Record<string, MetricType> = { heightCm: 'height', ...MEASURED_FIELD_METRIC };

// The SI unit each input field holds.
export const FIELD_UNITS: Record<string, string> = Object.fromEntries(
  Object.entries(FIELD_METRIC_MAP).map(([field, metric]) => [field, CANONICAL_UNITS[metric]]),
);

export const METRIC_LABELS: Record<string, string> = {
  weight: 'Weight',
  waist: 'Waist',
  hba1c: 'HbA1c',
  ldl: 'LDL cholesterol',
  hdl: 'HDL cholesterol',
  triglycerides: 'Triglycerides',
  total_cholesterol: 'Total cholesterol',
  apob: 'ApoB',
  systolic_bp: 'Systolic BP',
  diastolic_bp: 'Diastolic BP',
  creatinine: 'Creatinine',
  psa: 'PSA',
  lpa: 'Lp(a)',
};

// No record row carries the combined blood pressure label.
export const BLOOD_PRESSURE_LABEL = 'Blood pressure';

export const PREFILL_FIELDS: ReadonlyArray<keyof HealthInputs> = [
  'heightCm', 'sex', 'birthYear', 'birthMonth', 'alcohol',
];

// These are immutable time-series measurements that accumulate over time.
export const LONGITUDINAL_FIELDS: ReadonlyArray<keyof HealthInputs> = [
  'weightKg', 'waistCm', 'hba1c', 'creatinine', 'psa', 'apoB', 'ldlC', 'totalCholesterol', 'hdlC',
  'triglycerides', 'systolicBp', 'diastolicBp', 'lpa',
];

// A typed value must not be overridden by history.
// Pass one row per metric in previous, the newest active one.
export function mergeLongitudinalInputs(
  inputs: Partial<HealthInputs>,
  previous: ReadonlyArray<Pick<ApiMeasurement, 'metricType' | 'value' | 'comparator'> & { recordedAt?: string }>,
): Partial<HealthInputs> {
  let base = { ...inputs };
  for (const m of previous) {
    const field = METRIC_TO_FIELD[m.metricType];
    if (field && (LONGITUDINAL_FIELDS as readonly string[]).includes(field) && base[field] === undefined && !limitOf(base, field)) {
      base = withRowValue(base, field, m.value, m.comparator, field === 'psa' ? datedPsa(m, inputs)?.line : undefined);
    }
  }
  return base;
}

// The matrix draws its rows in this order.
export const BLOOD_TEST_METRICS: ReadonlyArray<string> = Object.keys(CORE_BLOOD_UNITS);

export const VITAL_METRICS: ReadonlyArray<string> = ['weight', 'waist', 'systolic_bp', 'diastolic_bp'];

export interface ApiMeasurement {
  id: string;
  metricType: string;
  value: number;
  recordedAt: string;
  createdAt: string;
  // Older API responses may omit these audit fields.
  source?: import('./validation').MeasurementSource;
  externalId?: string | null;
  status?: import('./validation').MeasurementStatus;
  correctsId?: string | null;
  // For a lab result printed as a limit, value is its bound.
  comparator?: import('./lab-limits').Comparator;
}

export interface ApiMedication {
  id: string;
  medicationKey: string;
  drugName: string;           // e.g., 'atorvastatin', 'yes', 'not_yet'
  doseValue: number | null;   // null for non-drug fields
  doseUnit: string | null;    // null for non-drug fields
  updatedAt: string;
}

export type SavedMedicationRow = Pick<ApiMedication, 'medicationKey' | 'drugName' | 'doseValue'> & { doseUnit?: string | null };
// Read the saved dose in mg. Use rawDose only if rows already hold mg
// or the caller uses no dose number.
export type DoseReader = (row: SavedMedicationRow) => number | null;
export const rawDose: DoseReader = (m) => m.doseValue;

export function medicationsToInputs(
  medications: ReadonlyArray<SavedMedicationRow>, readDose: DoseReader,
): import('./types').MedicationInputs {
  const inputs: import('./types').MedicationInputs = {};
  for (const m of medications) {
    // A hand-edited file may have a non-string name. Treat it as unanswered.
    if (typeof m.drugName !== 'string') continue;
    switch (m.medicationKey) {
      case 'statin':
        inputs.statin = {
          drug: m.drugName,
          dose: readDose(m),
        };
        break;
      case 'ezetimibe':
        if (m.drugName === 'ezetimibe' && m.doseValue !== null) {
          inputs.ezetimibe = 'yes';
        } else {
          inputs.ezetimibe = m.drugName as 'not_yet' | 'yes' | 'no' | 'not_tolerated';
        }
        break;
      case 'statin_escalation':
        inputs.statinEscalation = m.drugName as 'not_yet' | 'not_tolerated';
        break;
      case 'bempedoic_acid':
        inputs.bempedoicAcid = m.drugName as import('./types').BempedoicAcidValue;
        break;
      case 'pcsk9i':
        if (m.drugName === 'pcsk9i' && m.doseValue !== null) {
          inputs.pcsk9i = 'yes';
        } else {
          inputs.pcsk9i = m.drugName as 'not_yet' | 'yes' | 'no' | 'not_tolerated';
        }
        break;
      case 'glp1':
        inputs.glp1 = { drug: m.drugName, dose: readDose(m) };
        break;
      case 'glp1_escalation':
        inputs.glp1Escalation = m.drugName as 'not_yet' | 'not_tolerated';
        break;
      case 'sglt2i':
        inputs.sglt2i = { drug: m.drugName, dose: readDose(m) };
        break;
      case 'metformin':
        inputs.metformin = m.drugName as import('./types').MetforminValue;
        break;
    }
  }
  return inputs;
}

export { SCREENING_RANGES, screeningRange, screeningsToInputs, type ApiScreening } from './screening-inputs';

// Pass the newest PSA checked for range and day.
// The row wins in the same month because the answer gives no day.
export function withPsaMeasurement(
  screenings: import('./types').ScreeningInputs,
  psa: { value: number; recordedAt: string; comparator?: unknown; raisedBefore?: true } | undefined,
  birth: Birth,
  now: Date,
): import('./types').ScreeningInputs {
  const { prostatePsaValue: value, prostateLastDate: recordedAt } = screenings;
  const day = psa?.recordedAt.slice(0, 10);
  const band = psa && datedPsa(psa, birth, now);
  if (!psa || !day || (recordedAt ?? '') > day) {
    if (value !== undefined) return { ...screenings, prostatePsaBand: datedPsa({ value, recordedAt: recordedAt ?? now.toISOString() }, birth, now) };
    if (band?.kind === 'raised' || (band?.kind === 'undecided' && band.raisedBefore))
      return { ...screenings, prostatePsaBand: { kind: 'undecided', line: datedPsa({ value: 0, recordedAt }, birth, now)?.line ?? band.line, raisedBefore: true } };
    return screenings;
  }
  const { comparator } = comparatorOf(psa);
  return {
    ...screenings, prostateLastDate: day, prostatePsaValue: comparator ? undefined : psa.value,
    prostatePsaLimit: comparator ? { comparator, bound: psa.value } : undefined,
    prostatePsaBand: band,
  };
}

export interface ApiProfile {
  sex: number | null;
  birthYear: number | null;
  birthMonth: number | null;
  unitSystem: number | null;
  firstName: string | null;
  lastName: string | null;
  height: number | null;
  // Absent or null when unanswered.
  alcohol?: AlcoholAnswer | null;
}

export function measurementsToInputs(
  measurements: ApiMeasurement[],
  profile?: ApiProfile | null,
): Partial<HealthInputs> {
  let inputs: Partial<HealthInputs> = {};
  for (const m of measurements) {
    const field = METRIC_TO_FIELD[m.metricType];
    if (!field) continue;
    if (m.comparator || limitOf(inputs, field)) inputs = withRowValue(inputs, field, m.value, m.comparator,
      field === 'psa' ? datedPsa(m, { birthYear: profile?.birthYear ?? undefined, birthMonth: profile?.birthMonth ?? undefined })?.line : undefined);
    else (inputs as Record<string, unknown>)[field] = m.value;
  }

  if (profile) {
    if (profile.sex != null) {
      inputs.sex = decodeSex(profile.sex);
    }
    if (profile.birthYear != null) {
      inputs.birthYear = profile.birthYear;
    }
    if (profile.birthMonth != null) {
      inputs.birthMonth = profile.birthMonth;
    }
    if (profile.unitSystem != null) {
      inputs.unitSystem = decodeUnitSystem(profile.unitSystem);
    }
    if (profile.height != null) {
      inputs.heightCm = profile.height;
    }
    // The file may be hand-edited. Only the two answers count.
    if (isAlcoholAnswer(profile.alcohol)) {
      inputs.alcohol = profile.alcohol;
    }
  }

  return inputs;
}

export function diffInputsToMeasurements(
  current: Partial<HealthInputs>,
  previous: Partial<HealthInputs>,
): Array<{ metricType: string; value: number }> {
  const changes: Array<{ metricType: string; value: number }> = [];

  for (const [field, metricType] of Object.entries(FIELD_TO_METRIC)) {
    const currentVal = current[field as keyof HealthInputs];
    const previousVal = previous[field as keyof HealthInputs];

    if (currentVal !== undefined && currentVal !== previousVal) {
      changes.push({ metricType, value: currentVal as number });
    }
  }

  return changes;
}

// 1 for height and weight, 2 for sex, 3 for birth date, 4 once done.
export type FormStage = 1 | 2 | 3 | 4;

// Pass the newest saved row per metric. A typed value wins.
// A half-typed "1" of "180" must not open the next stage.
export function computeFormStage(
  inputs: Partial<HealthInputs>,
  saved: ReadonlyArray<Pick<ApiMeasurement, 'metricType' | 'value'>> = [],
  now: string | Date = new Date(),
): FormStage {
  const merged = mergeLongitudinalInputs(inputs, saved);
  if (!plausible(merged.heightCm, UNIT_DEFS.height.validationRange.si)) return 1;
  if (!plausible(merged.weightKg, UNIT_DEFS.weight.validationRange.si)) return 1;
  if (!isSex(merged.sex)) return 2;
  return birthKept(merged, now) ? 4 : 3;
}
const plausible = (v: number | undefined, r: ValidationRange) => v !== undefined && !rangeFault(r, v);

// A chat weight is the onboarding answer only while the saved record lacks a plausible weight.
export function weightStepOpen(saved: ReadonlyArray<Pick<ApiMeasurement, 'metricType' | 'value'>>): boolean {
  return !plausible(mergeLongitudinalInputs({}, saved).weightKg, UNIT_DEFS.weight.validationRange.si);
}

export interface RecordHoldings {
  saved: ReadonlyArray<Pick<ApiMeasurement, 'metricType'>>;
  medications?: ReadonlyArray<unknown>;
  screenings?: ReadonlyArray<unknown>;
  supplements?: ReadonlyArray<unknown>;
  documents?: ReadonlyArray<unknown>;
  labValues?: ReadonlyArray<unknown>;
}

export function opensFullForm(stage: FormStage, record: RecordHoldings): boolean {
  const { saved, ...lists } = record;
  return stage === 4 || saved.some(m => m.metricType !== 'weight') || Object.values(lists).some(list => (list?.length ?? 0) > 0);
}
