// The My data tab's medications, supplements and value history (US-25 AC8, AC9; the record
// profile, US-77). The medicine questions are health-core's plain record form
// (record-medication-form.ts); every write is the shared one (record-writes.ts for medicines
// and screening answers, upsertSupplement) behind the API's own schema. Swift renders what
// comes out and sends answers back; it decides nothing clinical. Nothing here grades a value.
import { CORE_BLOOD_UNITS, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { isActive, isCoreRow } from '../../packages/health-core/src/blood-tests';
import { computeRecordPlan, type RecordPlan } from '../../packages/health-core/src/record-plan';
import { recordMedicationWrite } from '../../packages/health-core/src/record-medication-form';
import { recordMedicineWrite, type MedicineStatus } from '../../packages/health-core/src/record-medicine-rows';
import { saveRecordMedication, saveRecordScreening } from '../../packages/health-core/src/record-writes';
import { screeningMonths, type FormField, type FormSection } from '../../packages/health-core/src/input-form';
import { recordScreeningForms } from '../../packages/health-core/src/record-screening-form';
import * as z from '../../packages/health-core/src/zod';
import { SCREENING_KEYS, medicationSchema, screeningSchema, supplementSchema } from '../../packages/health-core/src/upsert-schemas';
import { localDay } from '../../packages/health-core/src/merge';
import { METRIC_LABELS, METRIC_TO_FIELD } from '../../packages/health-core/src/mappings';
import { latestActivePerMetric } from '../../packages/health-core/src/measurement-history';
import { isVersionMarker } from '../../packages/health-core/src/health-records-import';
import type { MetricType } from '../../packages/health-core/src/units';
import { BLOOD_PRESSURE, pressureHistory } from '../../packages/health-core/src/record-pressure-history';
import { cellUnitFor, type UnitChoices } from '../../packages/health-core/src/record-display-units';
import type { EditOutcome } from './my-data';
import type { FormEdit } from './contract';
import { cellFromSI, cellLabel } from '../../packages/health-core/src/cell-unit';
import { comparatorOf, isComparator } from '../../packages/health-core/src/lab-limits';
import { groupLabValues, labValueLabel, mixedUnitsNote, savedLabText } from '../../packages/health-core/src/lab-series';
import { displayLabUnit, labSlotKey, resolveLabCatalogEntry } from '../../packages/health-core/src/lab-catalog';
import { medicationAnnotations, medicationChanges } from '../../packages/health-core/src/medication-annotations';
import { formsAndBasis, type FormsView } from '../../packages/health-core/src/record-forms';
import { rowText } from '../../packages/health-core/src/record-derived-rows';
import type { HistoryRow, MetricHistory } from '../../packages/health-core/src/record-pressure-history';

/** The record plan for `now` and `choices`; null when it cannot be made (no usable height; US-07 AC8). */
export function planOf(file: RoadmapFile, now: string, choices: UnitChoices): RecordPlan | null {
  try {
    return computeRecordPlan(file, new Date(now), choices);
  } catch {
    return null;
  }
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

/** A metric's or a lab test's rows as a history lists them: newest day first; within a day,
 *  newest written first, the active row above the ones it replaced. */
function newestFirst(a: { recordedAt: string; createdAt?: string | null; status?: string }, b: { recordedAt: string; createdAt?: string | null; status?: string }): number {
  return b.recordedAt.slice(0, 10).localeCompare(a.recordedAt.slice(0, 10)) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))
    || Number(isActive(b)) - Number(isActive(a));
}

/** A row's status as a page shows it: a legacy row with none is active (c71d283c). */
const shownStatus = (row: { status?: string }): HistoryRow['status'] => (isActive(row) ? 'active' : 'entered-in-error');

/**
 * Every value recorded for a metric, newest day first, entered-in-error rows
 * included (the app strikes them through), Health Records version markers left
 * out (US-72 AC5). The record is append-only: this
 * view offers corrections, never removal.
 */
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
