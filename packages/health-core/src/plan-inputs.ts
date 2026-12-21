// A record file's plan inputs, and the lab eGFR the plan may read (US-30 AC2, US-07 AC7). Moved verbatim out of
// plan.ts, which re-exports those its importers read (all but PlanInputs and isLabEgfrRow), so a caller can derive
// inputs without the plan engine plan.ts pulls in. So are the plan's lab rows (out of plan.ts) and the strip every
// plan caller shares (out of plan-from-inputs.ts; plan.ts re-exports it).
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
import { unitSystemOf, type UnitSystem } from './units';
import { PRESSURE_ORDER, sanitizeInputs, type validateHealthInputs } from './validation';

// ---------------------------------------------------------------------------
// Derive — the same path the widget takes (US-30 AC2)
// ---------------------------------------------------------------------------

export interface PlanInputs {
  inputs: Partial<HealthInputs> & CreatinineDay;
  unitSystem: UnitSystem;
  medications: MedicationInputs;
  screenings: ScreeningInputs;
  /**
   * The winning row per metric, with its clinical date. A row whose value the
   * schema rejects is still here — the file says it, so the report shows it —
   * but `Plan.excluded` names those fields and the plan did not use them.
   */
  currentRows: ApiMeasurement[];
}

/**
 * File → inputs, exactly as the widget derives them: the newest active row per
 * metric (US-07 AC4), blood pressure the newest complete reading (AC30),
 * mapped through `measurementsToInputs` over the file's profile, medications
 * and screenings converted by health-core. Per-field display-unit overrides
 * are deliberately absent — those live in the browser's localStorage, never in the record, so the CLI renders in `profile.unitSystem`.
 */
export function derivePlanInputs(file: RoadmapFile, now = new Date(), readDose?: DoseReader): PlanInputs {
  // Vitals from `measurements`, blood tests from their core rows (US-66 AC7).
  const active = currentValueRows(file) as ApiMeasurement[];
  const currentRows = planCurrentRows(active);
  const creatinine = currentRows.find((r) => r.metricType === 'creatinine');
  return {
    inputs: withLabEgfr(
      measurementsToInputs(currentRows, fileProfileToApi(file.profile)),
      creatinine ? dayOf(creatinine.recordedAt) : null, labEgfrOf(file.labValues), localDay(now),
    ),
    unitSystem: unitSystemOf(file.profile),
    medications: medicationsToInputs(file.medications, readDose),
    screenings: screeningsToInputs(fileScreeningRows(file.screenings), now),
    currentRows,
  };
}

/** A lab row as `labEgfrOf` reads it: the file's rows and the widget's both fit. */
type LabRowLike = Pick<FileLabValue, 'id' | 'metricName' | 'value' | 'unit' | 'recordedAt'> & { createdAt?: string; status?: string; comparator?: Comparator };

/**
 * The lab's printed creatinine eGFR and its day: one candidate for the plan's
 * eGFR (US-07 AC7). One printed as a limit carries it (US-12 AC20), and holds
 * `labEgfr` only when the limit decides: the representative, never shown.
 */
export type LabEgfr = Pick<HealthInputs, 'labEgfr'> & Required<Pick<HealthInputs, 'labEgfrDate'>> & { labEgfrLimit?: InputLimit };

/**
 * US-07 AC7: the latest active lab `egfr` row (the creatinine eGFR: never
 * cystatin C or combined), in the catalogue's unit and the schema's range;
 * null when there is none. A limit is graded by US-12 AC20's rule; one that
 * does not decide is still the latest eGFR, never passed over for an older one.
 */
export function labEgfrOf(labValues: readonly LabRowLike[]): LabEgfr | null {
  const lab = latestActivePerMetric(labValues.filter(isLabEgfrRow).map((l) => ({ ...l, metricType: 'egfr' })))[0];
  return lab ? labEgfrFrom(lab.value, dayOf(lab.recordedAt), lab.comparator) : null;
}

/** A lab's creatinine eGFR the plan reads: in the catalogue's unit and the schema's range. */
export function isLabEgfrRow(l: LabRowLike): boolean {
  return labSlotKey(l.metricName) === 'egfr' && l.unit === resolveLabCatalogEntry(l.metricName)?.unit && 'labEgfr' in sanitizeInputs({ labEgfr: l.value });
}

/** A lab eGFR candidate from its printed number, day and code: a limit graded by
 *  US-12 AC20's rule, the record's row and the widget's cached copy alike. */
export function labEgfrFrom(value: number, labEgfrDate: string, comparator?: Comparator): LabEgfr {
  const { labEgfr, limits } = withRowValue<Partial<HealthInputs>>({}, 'labEgfr', value, comparator);
  return { ...(labEgfr === undefined ? {} : { labEgfr }), labEgfrDate, ...(limits?.labEgfr ? { labEgfrLimit: limits.labEgfr } : {}) };
}

/**
 * US-07 AC7 (Brad 2026-10-27): the inputs with the lab's printed eGFR set when
 * it is the plan's eGFR, and cleared when it is not. The candidates are `lab`
 * (labEgfrOf) and the eGFR calculated from the creatinine the inputs hold,
 * dated `creatinineDay`. Only an eGFR the plan can calculate competes: a
 * creatinine the schema keeps, a birth year, a sex (AC8) and no known minor on
 * the creatinine's day (isKnownMinor's rule). The newer by day wins; on
 * the same day the lab's does, since ours may come from a misread creatinine.
 * A creatinine with no date (typed, not yet saved: `null`) is `today`'s, the
 * day it would be saved with. A newer creatinine the plan cannot calculate
 * from (no sex, no birth year, or taken by a known minor on its day) keeps the
 * lab's, with `labEgfrOutdated` (AC8).
 * The day itself goes on as `creatinineDay`, for the age the eGFR is worked out at,
 * `today` for a typed one: the chat sends it, so the server never guesses it.
 */
export function withLabEgfr<T extends Partial<HealthInputs>>(
  inputs: T, creatinineDay: string | null, lab: LabEgfr | null, today: string,
): T & CreatinineDay {
  const { labEgfr: _value, labEgfrDate: _day, labEgfrOutdated: _outdated, creatinineDay: _was, limits, ...rest } = inputs as T & CreatinineDay;
  const others = withoutLimit(limits, 'labEgfr');
  const kept = others.limits ?? {};
  const usable = sanitizeInputs({ creatinine: inputs.creatinine, birthYear: inputs.birthYear, birthMonth: inputs.birthMonth, sex: inputs.sex });
  // A creatinine printed as a limit is held, but no eGFR is worked out from it (US-12 AC20).
  const day = creatinineDay ?? today;
  const newer = !!lab && (usable.creatinine !== undefined || !!kept.creatinine) && day > lab.labEgfrDate;
  // US-07 AC7: none from a creatinine taken by a known minor, so that one cannot outrank the lab's.
  const adult = usable.birthYear !== undefined && !isKnownMinorOnDay(usable.birthYear, usable.birthMonth, day);
  const ours = !lab || (newer && !kept.creatinine && adult && usable.sex !== undefined);
  // AC8: a newer creatinine the plan cannot read yet, or one printed as a limit, leaves the lab eGFR standing, marked outdated.
  // US-12 AC20: a limit that does not decide stands too, with no number; the
  // plan then has no eGFR, and never works one out from an older creatinine.
  const { labEgfrLimit, ...value } = lab ?? {};
  const out = ours ? { ...rest, ...others } : {
    ...rest, ...value, ...(newer ? { labEgfrOutdated: true } : {}),
    ...(labEgfrLimit ? { limits: { ...kept, labEgfr: labEgfrLimit } } : others),
  };
  return { ...out, ...(creatinineDay || inputs.creatinine !== undefined ? { creatinineDay: day } : {}) } as T & CreatinineDay;
}

export interface PlanLab {
  /** The row id — what `edit-record.ts correct --id` takes. */
  id: string;
  key: string;
  label: string;
  value: number;
  unit: string;
  date: string;
  /** Printed as a limit: `value` is its bound (US-12 AC20). */
  comparator?: Comparator;
}

/** Latest active row per lab test, named and unit-labelled from the catalogue. A core value is a current value, never listed here (US-66 AC8). */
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

/**
 * What the plan computes from (US-07 AC11): the inputs with every field
 * validation refused left out, so the rest still plans. A pair left out as
 * swapped is marked `pressureOrder`, which turns the blood pressure prompt
 * into "check your reading". Null when the height itself is refused: no plan.
 * The plan, the web form and the iPhone all strip through this one rule.
 */
export function planInputsFrom(inputs: Partial<HealthInputs>, validation: ReturnType<typeof validateHealthInputs>): SuggestionInputs | null {
  const issues = validation.errors?.issues ?? [];
  const invalid = new Set(issues.map((i) => String(i.path[0])));
  if (invalid.has('heightCm')) return null;
  const stripped: Record<string, unknown> = { ...inputs };
  let limits = inputs.limits;
  // A field left out goes with its limit (US-12 AC20): an inverted pressure printed as a limit too.
  for (const field of invalid) { stripped[field] = undefined; limits = withoutLimit(limits, field).limits; }
  if (limits) stripped.limits = limits; else delete stripped.limits;
  if (issues.some((i) => i.message === PRESSURE_ORDER)) stripped.pressureOrder = true;
  return stripped as unknown as SuggestionInputs;
}

/** The input fields validation refused, each once: the plan's `excluded`, as the full and record plans list it. */
export function excludedFields(validation: ReturnType<typeof validateHealthInputs>): string[] {
  return [...new Set(validation.errors?.issues.map((i) => String(i.path[0])) ?? [])];
}
