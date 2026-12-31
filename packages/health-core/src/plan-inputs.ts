import { currentValueRows, isActive, isCoreRow } from './blood-tests';
import { isKnownMinorOnDay } from './calc-basic';
import { planCurrentRows } from './day-readings';
import { fileProfileToApi, fileScreeningRows } from './file-inputs';
import { displayLabUnit, labSlotKey, resolveLabCatalogEntry } from './lab-catalog';
import { comparatorOf, withRowValue, withoutLimit, type Comparator, type InputLimit } from './lab-limits';
import { measurementsToInputs, medicationsToInputs, screeningsToInputs, type ApiMeasurement, type DoseReader } from './mappings';
import { latestActivePerMetric } from './measurement-history';
import { cmpStr, dayOf, localDay } from './merge';
import type { FileLabValue, RoadmapFile } from './roadmap-file';
import type { CreatinineDay, HealthInputs, MedicationInputs, ScreeningInputs, SuggestionInputs } from './types';
import { HIGH_POTASSIUM, unitSystemOf, type UnitSystem } from './units';
import { PRESSURE_ORDER, sanitizeInputs, type validateHealthInputs } from './validation';


export interface PlanInputs {
  inputs: Partial<HealthInputs> & CreatinineDay;
  unitSystem: UnitSystem;
  medications: MedicationInputs;
  screenings: ScreeningInputs;
  // The report shows even rows the schema rejects. The plan excludes those fields.
  currentRows: ApiMeasurement[];
  potassium?: SuggestionInputs['potassium'];
}

export function derivePlanInputs(file: RoadmapFile, readDose: DoseReader, now = new Date()): PlanInputs {
  const potassium = newestPotassium(file.labValues);
  const active = currentValueRows(file) as ApiMeasurement[];
  const currentRows = planCurrentRows(active);
  const creatinine = currentRows.find((r) => r.metricType === 'creatinine');
  return {
    ...(potassium && { potassium }),
    inputs: withLabEgfr(
      { ...measurementsToInputs(currentRows, fileProfileToApi(file.profile)), ...potassiumGate(potassium) },
      creatinine ? dayOf(creatinine.recordedAt) : null, labEgfrOf(file.labValues), localDay(now),
    ),
    unitSystem: unitSystemOf(file.profile),
    medications: medicationsToInputs(file.medications, readDose),
    screenings: screeningsToInputs(fileScreeningRows(file.screenings, file.screeningHistory), now),
    currentRows,
  };
}

type LabRowLike = Pick<FileLabValue, 'id' | 'metricName' | 'value' | 'unit' | 'recordedAt'> & { createdAt?: string; status?: string; comparator?: Comparator };

// For a limit, `labEgfr` holds a representative only when the limit decides. Never show it.
export type LabEgfr = Pick<HealthInputs, 'labEgfr'> & Required<Pick<HealthInputs, 'labEgfrDate'>> & { labEgfrLimit?: InputLimit };

// Never pass over a limit that does not decide for an older eGFR.
export function labEgfrOf(labValues: readonly LabRowLike[]): LabEgfr | null {
  const lab = latestActivePerMetric(labValues.filter(isLabEgfrRow).map((l) => ({ ...l, metricType: 'egfr' })))[0];
  return lab ? labEgfrFrom(lab.value, dayOf(lab.recordedAt), lab.comparator) : null;
}

// Creatinine eGFR only, never cystatin C or combined.
export function isLabEgfrRow(l: LabRowLike): boolean {
  return labSlotKey(l.metricName) === 'egfr' && l.unit === resolveLabCatalogEntry(l.metricName)?.unit && 'labEgfr' in sanitizeInputs({ labEgfr: l.value });
}

// No urine potassium. The catalogue does not know the serum and plasma names.
const POTASSIUM_WORDS = new Set(['potassium', 'k', 'serum', 'plasma', 'blood', 'whole', 'level', 's', 'p']);
function isBloodPotassium(name: string): boolean {
  const words = name.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
  return words.every((w) => POTASSIUM_WORDS.has(w)) && words.some((w) => w === 'potassium' || w === 'k');
}

function newestPotassium(labValues: readonly LabRowLike[]): LabRowLike | undefined {
  const entry = resolveLabCatalogEntry('potassium')!;
  const rows = labValues.filter((l) => isBloodPotassium(l.metricName) && displayLabUnit(l.unit, entry) === entry.unit);
  return latestActivePerMetric(rows.map((l) => ({ ...l, metricType: 'potassium' })))[0];
}

export function highPotassiumOf(labValues: readonly LabRowLike[]): Pick<HealthInputs, 'highPotassium'> {
  return potassiumGate(newestPotassium(labValues));
}

function potassiumGate(newest: LabRowLike | undefined): Pick<HealthInputs, 'highPotassium'> {
  if (!newest || newest.comparator?.startsWith('<')) return {};
  // Brad, 2027-01-01. A printed "> 5" can include 5.5.
  return newest.value >= (newest.comparator?.startsWith('>') ? 5 : HIGH_POTASSIUM) ? { highPotassium: true } : {};
}

export function labEgfrFrom(value: number, labEgfrDate: string, comparator?: Comparator): LabEgfr {
  const { labEgfr, limits } = withRowValue<Partial<HealthInputs>>({}, 'labEgfr', value, comparator);
  return { ...(labEgfr === undefined ? {} : { labEgfr }), labEgfrDate, ...(limits?.labEgfr ? { labEgfrLimit: limits.labEgfr } : {}) };
}

// Dr Brad's rule. The newer result wins when the plan can calculate eGFR.
// On the same day the lab's wins, since ours may come from a misread creatinine.
export function withLabEgfr<T extends Partial<HealthInputs>>(
  inputs: T, creatinineDay: string | null, lab: LabEgfr | null, today: string,
): T & CreatinineDay {
  const { labEgfr: _value, labEgfrDate: _day, labEgfrOutdated: _outdated, creatinineDay: _was, limits, ...rest } = inputs as T & CreatinineDay;
  const others = withoutLimit(limits, 'labEgfr');
  const kept = others.limits ?? {};
  const usable = sanitizeInputs({ creatinine: inputs.creatinine, birthYear: inputs.birthYear, birthMonth: inputs.birthMonth, sex: inputs.sex });
  // A typed, unsaved creatinine has no date (null). Use today for the age calculation.
  const day = creatinineDay ?? today;
  const newer = !!lab && (usable.creatinine !== undefined || !!kept.creatinine) && day > lab.labEgfrDate;
  // Never calculate eGFR from a creatinine printed as a limit or taken by a known minor.
  const adult = usable.birthYear !== undefined && !isKnownMinorOnDay(usable.birthYear, usable.birthMonth, day);
  const ours = !lab || (newer && !kept.creatinine && adult && usable.sex !== undefined);
  // A lab limit that does not decide leaves no eGFR. Never calculate one from an older creatinine.
  const { labEgfrLimit, ...value } = lab ?? {};
  const out = ours ? { ...rest, ...others } : {
    ...rest, ...value, ...(newer ? { labEgfrOutdated: true } : {}),
    ...(labEgfrLimit ? { limits: { ...kept, labEgfr: labEgfrLimit } } : others),
  };
  // Attach creatinineDay for the age calculation so the server never guesses it.
  return { ...out, ...(creatinineDay || inputs.creatinine !== undefined ? { creatinineDay: day } : {}) } as T & CreatinineDay;
}

export interface PlanLab {
  id: string;
  key: string;
  label: string;
  value: number;
  unit: string;
  date: string;
  // When printed as a limit, `value` is its bound.
  comparator?: Comparator;
}

export function derivePlanLabs(file: RoadmapFile): PlanLab[] {
  const active = file.labValues.filter((l) => isActive(l) && !isCoreRow(l));
  const rows = latestActivePerMetric(active.map((l) => ({ ...l, metricType: labSlotKey(l.metricName) }))) as FileLabValue[];
  return rows
    .map((l) => {
      const entry = resolveLabCatalogEntry(l.metricName);
      return {
        id: l.id,
        key: labSlotKey(l.metricName),
        label: entry?.label ?? l.metricName,
        value: l.value,
        unit: displayLabUnit(l.unit, entry),
        date: String(l.recordedAt ?? '').slice(0, 10),
        ...comparatorOf(l),
      };
    })
    .sort((a, b) => cmpStr(a.label, b.label));
}

export function planInputsFrom(inputs: Partial<HealthInputs>, validation: ReturnType<typeof validateHealthInputs>): SuggestionInputs | null {
  if (excludedFields(validation).includes('heightCm')) return null;
  return usableInputs(inputs, validation) as SuggestionInputs;
}

// The inputs without their refused fields, which can leave no height.
// `pressureOrder` means the pair was left out as swapped. The prompt asks to check the reading.
export function usableInputs(inputs: Partial<HealthInputs>, validation: ReturnType<typeof validateHealthInputs>): Partial<SuggestionInputs> {
  const issues = validation.errors?.issues ?? [];
  const invalid = new Set(issues.map((i) => String(i.path[0])));
  const stripped: Record<string, unknown> = { ...inputs };
  let limits = inputs.limits;
  // A field left out goes with its limit, including inverted pressure.
  for (const field of invalid) { stripped[field] = undefined; limits = withoutLimit(limits, field).limits; }
  if (limits) stripped.limits = limits; else delete stripped.limits;
  if (issues.some((i) => i.message === PRESSURE_ORDER)) stripped.pressureOrder = true;
  return stripped;
}

export function excludedFields(validation: ReturnType<typeof validateHealthInputs>): string[] {
  return [...new Set(validation.errors?.issues.map((i) => String(i.path[0])) ?? [])];
}
