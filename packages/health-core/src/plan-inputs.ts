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
import { HIGH_POTASSIUM, rangeFault, UNIT_DEFS, unitSystemOf, type UnitSystem } from './units';
import { PRESSURE_ORDER, sanitizeInputs, type validateHealthInputs } from './validation';


// Only `withLabFacts` makes these. A spread copy loses the private member and does not compile. A cast or `Object.assign` still passes.
declare class Projected { private readonly projected: true }
export type ProjectedInputs = Partial<HealthInputs> & CreatinineDay & Projected;

// What a plan may show.
export interface PlanParts {
  inputs: Partial<HealthInputs> & CreatinineDay;
  unitSystem: UnitSystem;
  medications: MedicationInputs;
  screenings: ScreeningInputs;
  // The report shows even rows the schema rejects. The plan excludes those fields.
  currentRows: ApiMeasurement[];
}

export interface PlanInputs extends PlanParts {
  inputs: ProjectedInputs;
  // Never in a plan, a chat request or the browser copy.
  labFacts: LabFacts;
}

export function derivePlanInputs(file: RoadmapFile, readDose: DoseReader, now = new Date()): PlanInputs {
  const active = currentValueRows(file) as ApiMeasurement[];
  const currentRows = planCurrentRows(active);
  const creatinine = currentRows.find((r) => r.metricType === 'creatinine');
  const labFacts = labFactsOf(file.labValues);
  return {
    inputs: withLabFacts(measurementsToInputs(currentRows, fileProfileToApi(file.profile)), creatinine ? dayOf(creatinine.recordedAt) : null, labFacts, now),
    unitSystem: unitSystemOf(file.profile),
    medications: medicationsToInputs(file.medications, readDose),
    screenings: screeningsToInputs(fileScreeningRows(file.screenings, file.screeningHistory), now),
    currentRows,
    labFacts,
  };
}

type LabRowLike = Pick<FileLabValue, 'id' | 'metricName' | 'value' | 'unit' | 'recordedAt'> & { createdAt?: string; status?: string; comparator?: Comparator };

// The newest row that can be used. An older usable row hides a newer refused one, so `refused` means no row can be used.
export type LabFact = { day: string } & ({ value: number } | { limit: Comparator; bound: number } | { refused: true });
export interface LabFacts { potassium: LabFact | null; egfr: LabFact | null }

interface LabFactRule {
  named: (row: LabRowLike) => boolean;
  usable: (row: LabRowLike) => boolean;
  join: (inputs: Partial<HealthInputs>, fact: LabFact | null, creatinineDay: string | null, today: string) => Partial<HealthInputs>;
}

const LAB_FACTS: Record<keyof LabFacts, LabFactRule> = {
  potassium: {
    named: (row) => isBloodPotassium(row.metricName),
    usable: hasPotassiumUnit,
    join: ({ highPotassium: _was, ...inputs }, fact) => ({ ...inputs, ...highPotassiumFrom(fact) }),
  },
  egfr: {
    named: (row) => labSlotKey(row.metricName) === 'egfr',
    usable: isLabEgfrRow,
    join: (inputs, fact, creatinineDay, today) => withLabEgfr(inputs, creatinineDay, labEgfrFromFact(fact), today),
  },
};
const labFactNames = () => Object.keys(LAB_FACTS) as Array<keyof LabFacts>;

function newestFact({ named, usable }: LabFactRule, labValues: readonly LabRowLike[]): LabFact | null {
  const rows = labValues.filter(named).map((row) => ({ ...row, metricType: '' }));
  const row = latestActivePerMetric(rows.filter(usable))[0] ?? latestActivePerMetric(rows)[0];
  if (!row) return null;
  const day = dayOf(row.recordedAt);
  if (!usable(row)) return { day, refused: true };
  return row.comparator ? { day, limit: row.comparator, bound: row.value } : { day, value: row.value };
}

export function labFactsOf(labValues: readonly LabRowLike[]): LabFacts {
  return Object.fromEntries(labFactNames().map((name) => [name, newestFact(LAB_FACTS[name], labValues)])) as Record<keyof LabFacts, LabFact | null>;
}

/** The one step that joins saved or typed inputs to the lab facts. `creatinineDay` is null for a typed creatinine. */
export function withLabFacts(inputs: Partial<HealthInputs>, creatinineDay: string | null, facts: LabFacts, now: Date): ProjectedInputs {
  const today = localDay(now);
  return labFactNames().reduce((joined, name) => LAB_FACTS[name].join(joined, facts[name], creatinineDay, today), inputs) as ProjectedInputs;
}

// For a limit, `labEgfr` holds a representative only when the limit decides. Never show it.
export type LabEgfr = Pick<HealthInputs, 'labEgfr'> & Required<Pick<HealthInputs, 'labEgfrDate'>> & { labEgfrLimit?: InputLimit };

// Never pass over a limit that does not decide for an older eGFR.
export function labEgfrOf(labValues: readonly LabRowLike[]): LabEgfr | null {
  return labEgfrFromFact(newestFact(LAB_FACTS.egfr, labValues));
}

function labEgfrFromFact(fact: LabFact | null): LabEgfr | null {
  if (!fact || 'refused' in fact) return null;
  return 'limit' in fact ? labEgfrFrom(fact.bound, fact.day, fact.limit) : labEgfrFrom(fact.value, fact.day);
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

function hasPotassiumUnit(row: LabRowLike): boolean {
  const entry = resolveLabCatalogEntry('potassium')!;
  return displayLabUnit(row.unit, entry) === entry.unit;
}

export function highPotassiumOf(labValues: readonly LabRowLike[]): Pick<HealthInputs, 'highPotassium'> {
  return highPotassiumFrom(newestFact(LAB_FACTS.potassium, labValues));
}

// A lower bound of 5 can include the high line. An upper bound never closes advice.
function highPotassiumFrom(fact: LabFact | null): Pick<HealthInputs, 'highPotassium'> {
  if (!fact || 'refused' in fact) return {};
  const high = 'limit' in fact ? fact.limit.startsWith('>') && fact.bound >= 5 : fact.value >= HIGH_POTASSIUM;
  return high ? { highPotassium: true } : {};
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
  // Dr Brad, 2027-01-02: too high to be real still means a newer test. Below the range does not count yet.
  const tooHigh = inputs.creatinine !== undefined && rangeFault(UNIT_DEFS.creatinine.validationRange.si, inputs.creatinine) === 'above';
  const newer = !!lab && (usable.creatinine !== undefined || tooHigh || !!kept.creatinine) && day > lab.labEgfrDate;
  // Never calculate eGFR from a creatinine printed as a limit or taken by a known minor.
  const adult = usable.birthYear !== undefined && !isKnownMinorOnDay(usable.birthYear, usable.birthMonth, day);
  const ours = !lab || (newer && !tooHigh && !kept.creatinine && adult && usable.sex !== undefined);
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

// `pressureOrder` means the pair was left out as swapped. The prompt asks to check the reading.
export function planInputsFrom(inputs: Partial<HealthInputs>, validation: ReturnType<typeof validateHealthInputs>): SuggestionInputs | null {
  const issues = validation.errors?.issues ?? [];
  const invalid = new Set(issues.map((i) => String(i.path[0])));
  if (invalid.has('heightCm')) return null;
  const stripped: Record<string, unknown> = { ...inputs };
  let limits = inputs.limits;
  // A field left out goes with its limit, including inverted pressure.
  for (const field of invalid) { stripped[field] = undefined; limits = withoutLimit(limits, field).limits; }
  if (limits) stripped.limits = limits; else delete stripped.limits;
  if (issues.some((i) => i.message === PRESSURE_ORDER)) stripped.pressureOrder = true;
  return stripped as unknown as SuggestionInputs;
}

export function excludedFields(validation: ReturnType<typeof validateHealthInputs>): string[] {
  return [...new Set(validation.errors?.issues.map((i) => String(i.path[0])) ?? [])];
}
