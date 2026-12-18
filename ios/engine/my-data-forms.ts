// The My data tab's medications, supplements and value history (US-25 AC8, AC9; the record
// profile, US-77). The medicine questions are health-core's plain record form
// (record-medication-form.ts); every write is the shared one (record-writes.ts for medicines
// and screening answers, upsertSupplement) behind the API's own schema. Swift renders what
// comes out and sends answers back; it decides nothing clinical. Nothing here grades a value.
import { CORE_BLOOD_UNITS, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { isActive, isCoreRow } from '../../packages/health-core/src/blood-tests';
import type { PlanInputs } from '../../packages/health-core/src/plan-inputs';
import { computeRecordPlan, type RecordPlan } from '../../packages/health-core/src/record-plan';
import { recordMedicationForm, recordMedicationWrite } from '../../packages/health-core/src/record-medication-form';
import { recordMedicineRows, recordMedicineWrite, type MedicineRow, type MedicineStatus } from '../../packages/health-core/src/record-medicine-rows';
import { saveRecordMedication, saveRecordScreening } from '../../packages/health-core/src/record-writes';
import { whtrSeries } from '../../packages/health-core/src/whtr-series';
import { egfrSeries } from '../../packages/health-core/src/plan-series';
import {
  SUPPLEMENT_DOSE_UNITS, SUPPLEMENT_TEXT, takenSupplementNames,
  screeningMonths, type FormField, type FormSection,
} from '../../packages/health-core/src/input-form';
import { recordScreeningForms } from '../../packages/health-core/src/record-screening-form';
import { SUPPLEMENT_OPTIONS, type MedicationInputs } from '../../packages/health-core/src/types';
import * as z from '../../packages/health-core/src/zod';
import { SCREENING_KEYS, medicationSchema, screeningSchema, supplementSchema } from '../../packages/health-core/src/upsert-schemas';
import { localDay } from '../../packages/health-core/src/merge';
import { recentTrend } from '../../packages/health-core/src/recent-trend';
import { METRIC_LABELS, METRIC_TO_FIELD, medicationsToInputs } from '../../packages/health-core/src/mappings';
import { latestActivePerMetric } from '../../packages/health-core/src/measurement-history';
import { isVersionMarker } from '../../packages/health-core/src/health-records-import';
import type { MetricType } from '../../packages/health-core/src/units';
import { BLOOD_PRESSURE, pressureHistory } from './blood-pressure';
import { cellUnitFor, type UnitChoices } from '../../packages/health-core/src/record-display-units';
import type { EditOutcome } from './my-data';
import type { FormEdit } from './contract';
import { cellFromSI, cellLabel, limitCellText, type CellUnit } from '../../packages/health-core/src/cell-unit';
import { comparatorOf, formatGradedOrLimit, isComparator, type Comparator } from '../../packages/health-core/src/lab-limits';
import { groupLabValues, labValueLabel, mixedUnitsNote, savedLabText } from '../../packages/health-core/src/lab-series';
import { displayLabUnit, labSlotKey, resolveLabCatalogEntry } from '../../packages/health-core/src/lab-catalog';
import { medicationAnnotations, medicationChanges } from '../../packages/health-core/src/medication-annotations';

/** A supplement as the tab lists it. */
export interface SupplementRow {
  key: string;
  name: string;
  dose: number | null;
  unit: string | null;
  /** YYYY-MM-DD, the phone's own day (US-73 AC10b) */
  startedDay: string;
  /** A stopped one's latest stop, YYYY-MM-DD on the phone; null when active or no stop is recorded. */
  stoppedDay: string | null;
}

export interface SupplementsView {
  intro: string;
  active: SupplementRow[];
  /** Stopped ones, newest change first, so one can be taken again in a tap. */
  stopped: SupplementRow[];
  /** The catalogue not already taken: featured first (the web's quick-add chips), then the rest. */
  choices: Array<{ key: string; name: string; featured: boolean; dose: number | null; unit: string | null }>;
  units: string[];
  /** Names a typed add would leave as they are (health-core takenSupplementNames, US-06 AC29): the add sheet hides Add for one. */
  takenNames: string[];
}

export interface FormsView {
  medications: FormSection[];
  /** The record's medicines as class rows, one sheet each (record-medicine-rows.ts, Brad 2026-12-09). */
  medicines: MedicineRow[];
  /** The eGFR row as main draws it under creatinine (Brad 2026-12-09): the newest point of health-core egfrSeries, the
   *  lab's eGFR or ours from the core creatinine as main's plan picks it, a plain number with its source, previous value
   *  and trend; no stage word, colour or range. Null without a point. */
  egfr: EgfrRow | null;
  screenings: FormSection[];
  /** Why there are no screening questions, in plain words; null when there are. */
  screeningNote: string | null;
  supplements: SupplementsView;
  /** The months a past or future screening date may name, YYYY-MM, oldest first. */
  months: { past: string[]; future: string[] };
}

/** One row of a metric's history, newest first. */
export interface HistoryRow {
  id: string;
  value: string;
  /** YYYY-MM-DD */
  day: string;
  status: 'active' | 'entered-in-error';
  /** The value the plan uses now. */
  current: boolean;
  /** This row corrected an earlier one. */
  correction: boolean;
  /** A blood pressure's halves, a dash's place null (blood-pressure.ts). */
  systolic?: string | null;
  diastolic?: string | null;
  /** A blood pressure's half printed as a limit, as read ("< 125"); absent for an exact half
   *  (US-12 AC20a, #922). The chart draws that half hollow, out of its line. */
  systolicLimit?: string;
  diastolicLimit?: string;
  /** A blood pressure's halves as stored, unrounded; absent for a missing half (US-03 AC14). */
  systolicValue?: number;
  diastolicValue?: number;
  /** A blood pressure's active row ids, which a replace sends back as `seenIds`. */
  pairIds?: string[];
  /** A lab result printed as a limit (US-12 AC20): its bound in the row's unit, where the
   *  chart plots it, hollow and out of the line. `value` then reads "> 60". Absent otherwise. */
  bound?: number;
  /** A lab test's row: the unit it was reported in, as displayed (US-25 AC25). */
  unit?: string;
  /** The unrounded chart value in the displayed unit. A limit carries bound instead. */
  number?: number;
}

export interface MetricHistory {
  metric: string; label: string; unit: string; rows: HistoryRow[];
  /** The plan set the current value aside (outside the range it accepts), so it is not used (Codex R2). */
  excluded: boolean;
  /** The recorded medication changes this metric's chart marks, oldest first, as the web's
   *  chart does (health-core's medicationAnnotations). `metricHistory` always sends it. */
  markers: MedicationMarker[];
  /** A lab test reported in more than one unit: why the page draws no chart, in the web's words
   *  (`mixedUnitsNote`, US-21 AC3a). Absent otherwise. */
  unitsNote?: string;
  /** The waist-to-height series only: the row's trend, oldest first, health-core's recentTrend as the web draws it (US-62 AC43). */
  trend?: number[];
}

/** One recorded medication change on a metric page. */
export interface MedicationMarker {
  id: string;
  /** YYYY-MM-DD: the phone's own day of the recorded time, as the web plots it in the reader's. */
  day: string;
  /** "Recorded start: Atorvastatin 20mg" */
  label: string;
}

/** The edits this file answers: contract.ts's FORM_EDIT, part of its EDIT (I-2). */
export type { FormEdit } from './contract';

/** The record plan for `now` and `choices`; null when it cannot be made (no usable height; US-07 AC8). */
export function planOf(file: RoadmapFile, now: string, choices: UnitChoices): RecordPlan | null {
  try {
    return computeRecordPlan(file, new Date(now), choices);
  } catch {
    return null;
  }
}

/**
 * A supplement row as the tab lists it. The migration keeps rows in odd
 * shapes (hand edits, other writers), so each field is read defensively:
 * one odd row must never lock the tab.
 */
function supplementRow(row: RoadmapFile['supplements'][number], history: RoadmapFile['supplementHistory']): SupplementRow {
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  // An instant shows on the phone's own day (US-73 AC10b); a bare day, or text that is no date, as stored.
  const day = (value: unknown) => {
    const stored = text(value) ?? '';
    return stored.length > 10 && !Number.isNaN(Date.parse(stored)) ? localDay(stored) : stored.slice(0, 10);
  };
  const changes = (type: string) => history.filter((h) => h.supplementKey === row.supplementKey && h.changeType === type).map((h) => text(h.updatedAt) ?? '').sort();
  const stops = changes('stopped');
  // One taken again after a stop is "Since" that day, not its first start (Brad 2026-11-06).
  const restart = row.status === 'active' && stops.length > 0 ? changes('started').filter((at) => at > stops.at(-1)!).at(-1) : undefined;
  return {
    key: row.supplementKey, name: row.supplementName,
    dose: typeof row.doseValue === 'number' && Number.isFinite(row.doseValue) ? row.doseValue : null,
    unit: text(row.doseUnit), startedDay: day(restart ?? row.startedAt),
    stoppedDay: row.status === 'stopped' && stops.length > 0 ? day(stops.at(-1)) : null,
  };
}

/** Supplements with a usable key and name, as medicationsToInputs skips a nameless medication. */
function listable(file: RoadmapFile, status: 'active' | 'stopped') {
  return file.supplements.filter((s) => s.status === status && typeof s.supplementKey === 'string' && typeof s.supplementName === 'string');
}

/**
 * The questions for this record. A record these cannot be built from (an odd
 * row this code did not foresee) gets no questions and a plain note, so the
 * rest of My data still opens and saves (adversary R2). `derived`: the record's plan inputs at `now`,
 * when the caller has them already (US-25 AC58).
 */
export function formsOf(file: RoadmapFile, now: string, derived?: PlanInputs): FormsView {
  return formsAndBasis(file, now, derived).forms;
}

/** The forms, and the answers they were built on (null when they could not be): an
 *  answer is checked against the forms and written from the same answers. */
function formsAndBasis(file: RoadmapFile, now: string, derived?: PlanInputs): { forms: FormsView; basis: MedicationInputs | null } {
  try {
    // What the medicine questions read: the record's answers, as the plan reads them.
    const basis = medicationsToInputs(file.medications);
    return { forms: buildForms(file, now, basis, derived), basis };
  } catch {
    return {
      forms: {
        medications: [], medicines: [], egfr: null, screenings: [],
        screeningNote: 'Your medication, screening and supplement answers could not be read from this record.',
        supplements: { intro: SUPPLEMENT_TEXT.intro, active: [], stopped: [], choices: [], units: [...SUPPLEMENT_DOSE_UNITS], takenNames: [] },
        months: { past: [], future: [] },
      },
      basis: null,
    };
  }
}

function buildForms(file: RoadmapFile, now: string, meds: MedicationInputs, derived?: PlanInputs): FormsView {
  const taking = new Set(file.supplements.filter((s) => s.status === 'active').map((s) => s.supplementKey));
  const featuredFirst = [...SUPPLEMENT_OPTIONS].sort((a, b) => Number(b.category === 'featured') - Number(a.category === 'featured'));
  const today = localDay(new Date(now));
  return {
    // The plain medicine form, then the record's screening questions by age and sex (record-screening-form.ts).
    medications: recordMedicationForm(meds),
    medicines: recordMedicineRows(file.medications),
    egfr: egfrRow(file, now),
    ...recordScreeningForms(file, new Date(now), derived),
    supplements: {
      intro: SUPPLEMENT_TEXT.intro,
      active: listable(file, 'active').map((s) => supplementRow(s, file.supplementHistory)),
      stopped: listable(file, 'stopped').sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))).map((s) => supplementRow(s, file.supplementHistory)),
      choices: featuredFirst.filter((o) => !taking.has(o.key)).map((o) => ({
        key: o.key, name: o.name, featured: o.category === 'featured', dose: o.defaultDose ?? null, unit: o.defaultUnit ?? null,
      })),
      units: [...SUPPLEMENT_DOSE_UNITS],
      takenNames: takenSupplementNames(file.supplements),
    },
    months: { past: screeningMonths('past', today), future: screeningMonths('future', today) },
  };
}

/** Every field of a form, by key. */
function fieldsByKey(sections: FormSection[]): Map<string, FormField> {
  const map = new Map<string, FormField>();
  for (const field of sections.flatMap((s) => s.groups.flatMap((g) => g.fields))) if ('key' in field) map.set(field.key, field);
  return map;
}

/** An answer the question offers: a pickable option, a month in its range, or a whole number in its range. */
function offered(field: FormField, value: string, months: FormsView['months']): boolean {
  switch (field.kind) {
    case 'choice': return field.options.some((o) => o.value === value && !o.disabled);
    case 'month': return value === '' || (months[field.when].includes(value) && !(field.min && value < field.min));
    case 'number': {
      if (value === '') return true;
      const n = Number(value);
      return /^\d+$/.test(value) && n >= field.min && n <= field.max;
    }
    default: return false;
  }
}

type Outcome = { ok: true; file: RoadmapFile } | Extract<EditOutcome, { ok: false }>;

/**
 * The check a supplement edit passes. A key the record holds passes as it is: older browser records hold
 * custom keys over the 100 characters a new key may have (US-06 AC1a). So does the name stored under that
 * key, and only that name: the web form saves names the name pattern refuses (US-06 AC1d).
 */
export function supplementCheck(held: { supplementName: string } | undefined, name: string) {
  if (!held) return supplementSchema;
  const keyed = z.omit(supplementSchema, { supplementKey: true });
  return held.supplementName === name ? z.omit(keyed, { supplementName: true }) : keyed;
}

/**
 * One form answer. A medicine answer must be one the plain form shows now and
 * offers; its row is written by health-core's record write (saveRecordMedication,
 * with the full form's reset). A screening answer passes the API's own key and
 * value checks and the full form's own question and range check, then the record
 * write applies the full form's clears (saveRecordScreening).
 */
export function applyFormEdit(file: RoadmapFile, edit: Extract<FormEdit, { kind: 'medicationField' | 'screening' | 'medicine' }>, now: string): Outcome {
  // A medicine sheet's answer: only one the sheet offers, written through the record write.
  if (edit.kind === 'medicine') {
    const save = recordMedicineWrite({ key: edit.key, status: edit.status as MedicineStatus, drug: edit.drug, dose: edit.dose });
    if (!save || !['notTaking', 'taking', 'notTolerated'].includes(edit.status) || !medicationSchema.safeParse(save).success) {
      return { ok: false, reason: 'invalid-value', message: 'That is not an answer this medicine offers.' };
    }
    return { ok: true, file: saveRecordMedication(file, save, now).file };
  }
  if (edit.kind === 'medicationField') {
    const { forms, basis } = formsAndBasis(file, now);
    const field = fieldsByKey(forms.medications).get(edit.field);
    const save = basis && field && offered(field, edit.value, forms.months) ? recordMedicationWrite(basis, edit.field, edit.value) : null;
    // No basis, no forms: every answer is refused here.
    if (!save || !medicationSchema.safeParse(save).success) {
      return { ok: false, reason: 'invalid-value', message: 'That is not an answer this question offers.' };
    }
    return { ok: true, file: saveRecordMedication(file, save, now).file };
  }
  // A screening answer, behind the API's own key check.
  if (!(SCREENING_KEYS as readonly string[]).includes(edit.key)) {
    return { ok: false, reason: 'invalid-value', message: 'There is no such screening question.' };
  }
  if (edit.value !== '' && !screeningSchema.safeParse({ screeningKey: edit.key, value: edit.value }).success) {
    return { ok: false, reason: 'invalid-value', message: 'That is not a screening answer.' };
  }
  // Only an answer the record's form offers: its question applies at the record's age and sex, and the
  // answer is one it offers (a month in its range).
  const field = fieldsByKey(recordScreeningForms(file, new Date(now)).screenings).get(edit.key);
  const today = localDay(new Date(now));
  if (!field || !offered(field, edit.value, { past: screeningMonths('past', today), future: screeningMonths('future', today) })) {
    return { ok: false, reason: 'invalid-value', message: 'That is not an answer this question offers.' };
  }
  return { ok: true, file: saveRecordScreening(file, edit.key, edit.value, now) };
}

/**
 * Every value recorded for a metric, newest day first, entered-in-error rows
 * included (the app strikes them through), Health Records version markers left
 * out (US-72 AC5). The record is append-only: this
 * view offers corrections, never removal.
 */
/** A stored value as its cell shows it: a limit with its symbol, at places that keep it true (US-12 AC20).
 *  A PSA prints on its side of 4.0, as the web's PSA line does (US-06 AC18). */
export function rowText(metric: MetricType, row: { value: number; comparator?: Comparator }, unit: CellUnit): string {
  const { comparator } = comparatorOf(row);
  return metric === 'psa' ? formatGradedOrLimit('psa', row.value, 'si', comparator) : limitCellText(metric, row.value, unit, comparator);
}

/**
 * A lab test's history (US-25 AC25), as the web's lab value page lists it (ValuePage.tsx): every row
 * of the series (`labSlotKey`), newest day first and, within a day, newest written first, the active
 * row above the ones it replaced. A value printed as a limit reads with its symbol and carries its
 * bound (US-12 AC20). A lab test is never graded, so no row is "used" and none has a limit note.
 * A series whose active rows were reported in more than one unit lists each row's unit (US-21 AC3a).
 */
export function labHistory(file: RoadmapFile, seriesKey: string): MetricHistory {
  // A core row is a core test's, never a lab page's (US-66 AC8).
  const rows = file.labValues.filter((row) => !isCoreRow(row) && labSlotKey(row.metricName) === seriesKey);
  const [series] = groupLabValues(rows).flatMap((group) => group.series);
  const entry = resolveLabCatalogEntry(rows[0]?.metricName ?? seriesKey);
  const unitOf = (row: { unit?: string | null }) => displayLabUnit(row.unit ?? '', entry);
  const listed = [...rows].sort(newestFirst);
  return {
    metric: seriesKey,
    label: series?.label ?? labValueLabel(rows[0]?.metricName ?? seriesKey),
    unit: series?.unit ?? (listed.length ? unitOf(listed[0]) : ''),
    excluded: false,
    markers: [],
    rows: listed.map((row) => {
      const { comparator } = comparatorOf(row);
      return {
        id: row.id,
        value: savedLabText(row.value, comparator),
        day: row.recordedAt.slice(0, 10),
        status: shownStatus(row),
        current: false,
        correction: !!row.correctsId,
        unit: unitOf(row),
        // The chart's number, unrounded: the text is for reading (0.001 reads "0").
        ...(comparator ? { bound: row.value } : { number: row.value }),
      };
    }),
    ...(series?.mixedUnits ? { unitsNote: mixedUnitsNote([...new Set(series.points.map((p) => p.unit))]) } : null),
  };
}

/**
 * The waist-to-height series (US-73 AC7), one row a day, newest first, in a history's shape:
 * each day's waist over the current height (health-core whtrSeries), as a plain number. Read
 * only: a row's id is the series' own (`whtr:<row id>`), so no correction can reach the waist
 * behind it; that is corrected on its own page.
 */
/** The eGFR row's data: value, unit, day, source ("lab" or "calculated"), the previous point's value and the trend. */
export interface EgfrRow { value: string; unit: string; day: string; source: 'lab' | 'calculated'; previous: string | null; trend: number[] }

/** The eGFR row from health-core egfrSeries: one point a day, the lab's where it printed one, else ours. */
function egfrRow(file: RoadmapFile, now: string): EgfrRow | null {
  const points = egfrSeries(file, new Date(now));
  const [latest, before] = points;
  if (!latest) return null;
  return {
    value: String(latest.value), unit: resolveLabCatalogEntry('egfr')?.unit ?? 'mL/min/1.73m²', day: latest.day, source: latest.source,
    previous: before ? String(before.value) : null, trend: recentTrend(points, new Date(now)).map((p) => p.value),
  };
}

/** `summary`: only the newest two rows, with the same trend (US-25 AC61). */
export function derivedHistory(file: RoadmapFile, now: string, summary: boolean): MetricHistory {
  const points = whtrSeries(file);
  return {
    metric: 'whtr', label: 'Waist-to-height', unit: '', excluded: false, markers: [],
    rows: (summary ? points.slice(0, 2) : points).map((p, i) => ({
      id: `whtr:${p.id}`, value: p.ratio.toFixed(2), day: p.day, status: 'active' as const, current: i === 0, correction: false, number: p.ratio,
    })),
    trend: recentTrend(points, new Date(now)).map((p) => p.ratio),
  };
}

/** A metric's or a lab test's rows as a history lists them: newest day first; within a day,
 *  newest written first, the active row above the ones it replaced. */
function newestFirst(a: { recordedAt: string; createdAt?: string | null; status?: string }, b: { recordedAt: string; createdAt?: string | null; status?: string }): number {
  return b.recordedAt.slice(0, 10).localeCompare(a.recordedAt.slice(0, 10)) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))
    || Number(isActive(b)) - Number(isActive(a));
}

/** A row's status as a page shows it: a legacy row with none is active (c71d283c). */
const shownStatus = (row: { status?: string }): HistoryRow['status'] => (isActive(row) ? 'active' : 'entered-in-error');

export function metricHistory(file: RoadmapFile, metric: string, now = new Date().toISOString(), choices: UnitChoices = {}): MetricHistory {
  // No plan yet (no usable height): nothing is excluded, and nothing used.
  const excludedFields = planOf(file, now, {})?.excluded ?? [];
  // The web's own pins (US-25 AC9b): none for a metric no medication affects.
  const markers = (medicationAnnotations(medicationChanges(file.medicationHistory))[metric] ?? [])
    .map(({ id, date, label }) => ({ id, day: localDay(new Date(date)), label }));
  if (metric === BLOOD_PRESSURE) return { ...pressureHistory(file, excludedFields), markers };
  const shown = cellUnitFor(file, metric, choices);
  // A blood test's rows are its core lab rows in the core unit (US-66 AC7); a vital's, its measurements.
  // A version marker only carries a version the record has seen (US-72 AC5): not a value.
  const rows = [
    ...file.measurements.filter((row) => row.metricType === metric && !(metric in CORE_BLOOD_UNITS)),
    ...file.labValues.filter((row) => isCoreRow(row) && row.metricName === metric && row.unit === CORE_BLOOD_UNITS[metric])
      .map((row) => ({ ...row, metricType: metric })),
  ].filter((row) => !isVersionMarker(row));
  // The plan's own pick of the current value.
  const current = latestActivePerMetric(rows.filter(isActive))[0];
  return {
    metric,
    excluded: excludedFields.includes(METRIC_TO_FIELD[metric]),
    label: METRIC_LABELS[metric] ?? metric,
    unit: cellLabel(metric as MetricType, shown),
    markers,
    rows: [...rows]
      // Newest day first; within a day, newest written first, the active row above the ones it replaced.
      .sort(newestFirst)
      .map((row) => ({
        id: row.id,
        value: rowText(metric as MetricType, row, shown),
        day: row.recordedAt.slice(0, 10),
        status: shownStatus(row),
        current: row.id === current?.id,
        // A legacy row may lack the key: only a named row is a correction.
        correction: !!row.correctsId,
        [isComparator(row.comparator) ? 'bound' : 'number']: cellFromSI(metric as MetricType, row.value, shown),
      })),
  };
}
