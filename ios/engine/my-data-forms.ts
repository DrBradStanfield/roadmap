import { compareStored } from '../../packages/health-core/src/english';
import { CORE_BLOOD_UNITS, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { isActive, isCoreRow } from '../../packages/health-core/src/blood-tests';
import { computeRecordPlan, type RecordPlan } from '../../packages/health-core/src/record-plan';
import { recordMedicationWrite } from '../../packages/health-core/src/record-medication-form';
import { MEDICINE_ANSWER_REFUSED, recordMedicineWrite, type MedicineStatus } from '../../packages/health-core/src/record-medicine-rows';
import { saveRecordMedication, saveRecordScreening } from '../../packages/health-core/src/record-writes';
import { screeningMonths, type FormField, type FormSection } from '../../packages/health-core/src/input-form';
import { screeningNumberError } from '../../packages/health-core/src/screening-inputs';
import { AGREED_NOT_HAVING, SCREENING_RULES, followupStatusKey } from '../../packages/health-core/src/screening-rules';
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
import { CHANGED } from './blood-pressure';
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

export function planOf(file: RoadmapFile, now: string, choices: UnitChoices): RecordPlan | null {
  try {
    return computeRecordPlan(file, new Date(now), choices);
  } catch {
    return null;
  }
}

function fieldsByKey(sections: FormSection[]): Map<string, FormField> {
  const map = new Map<string, FormField>();
  for (const field of sections.flatMap((s) => s.groups.flatMap((g) => g.fields))) if ('key' in field) map.set(field.key, field);
  return map;
}

function offered(field: FormField, value: string, months: FormsView['months']): boolean {
  switch (field.kind) {
    case 'choice': return field.options.some((o) => o.value === value && !o.disabled);
    case 'month': return value === '' || (months[field.when].includes(value) && !(field.min && value < field.min));
    case 'number': return screeningNumberError(field, value) === null;
    default: return false;
  }
}

type Outcome = { ok: true; file: RoadmapFile } | Extract<EditOutcome, { ok: false }>;

// Older browser records hold custom keys over 100 characters.
// Only the name stored under that key may bypass the name pattern.
export function supplementCheck(held: { supplementName: string } | undefined, name: string) {
  if (!held) return supplementSchema;
  const keyed = z.omit(supplementSchema, { supplementKey: true });
  return held.supplementName === name ? z.omit(keyed, { supplementName: true }) : keyed;
}

export function applyFormEdit(file: RoadmapFile, edit: Extract<FormEdit, { kind: 'medicationField' | 'screening' | 'medicine' }>, now: string): Outcome {
  if (edit.kind === 'medicine') {
    const save = recordMedicineWrite({ key: edit.key, status: edit.status as MedicineStatus, drug: edit.drug, dose: edit.dose });
    if (!save || !['notTaking', 'taking', 'notTolerated'].includes(edit.status) || !medicationSchema.safeParse(save).success) {
      return { ok: false, reason: 'invalid-value', message: MEDICINE_ANSWER_REFUSED };
    }
    return { ok: true, file: saveRecordMedication(file, save, now).file };
  }
  if (edit.kind === 'medicationField') {
    const { forms, basis } = formsAndBasis(file, now);
    const field = fieldsByKey(forms.medications).get(edit.field);
    const save = basis && field && offered(field, edit.value, forms.months) ? recordMedicationWrite(basis, edit.field, edit.value) : null;
    if (!save || !medicationSchema.safeParse(save).success) {
      return { ok: false, reason: 'invalid-value', message: 'That is not an answer this question offers.' };
    }
    return { ok: true, file: saveRecordMedication(file, save, now).file };
  }
  if (!(SCREENING_KEYS as readonly string[]).includes(edit.key)) {
    return { ok: false, reason: 'invalid-value', message: 'There is no such screening question.' };
  }
  if (edit.value !== '' && !screeningSchema.safeParse({ screeningKey: edit.key, value: edit.value }).success) {
    return { ok: false, reason: 'invalid-value', message: 'That is not a screening answer.' };
  }
  const fields = fieldsByKey(recordScreeningForms(file, new Date(now)).screenings);
  const field = fields.get(edit.key);
  const today = localDay(new Date(now));
  const offers = !!field && offered(field, edit.value, { past: screeningMonths('past', today), future: screeningMonths('future', today) });
  // The answer is about the test on screen. Before the screen redraws, a sync can bring another test or complete
  // the follow-up, and then the form no longer offers this answer (US-07 AC1l).
  const about = edit.value === AGREED_NOT_HAVING ? SCREENING_RULES.find((r) => followupStatusKey(r) === edit.key) : undefined;
  const held = (key = '') => { const f = fields.get(key); return f && 'value' in f ? f.value : ''; };
  if (about && edit.seen && (!offers || held(about.choice.key) !== edit.seen.method || held(about.dateKey) !== edit.seen.date || held(about.result?.key) !== edit.seen.result)) {
    return { ok: false, reason: 'record-changed', message: CHANGED };
  }
  if (!offers) return { ok: false, reason: 'invalid-value', message: 'That is not an answer this question offers.' };
  return { ok: true, file: saveRecordScreening(file, edit.key, edit.value, now) };
}

// A lab test is never graded, so no row is used.
export function labPage(file: RoadmapFile, seriesKey: string) {
  const rows = file.labValues.filter((row) => !isCoreRow(row) && labSlotKey(row.metricName) === seriesKey);
  const [series] = groupLabValues(rows).flatMap((group) => group.series);
  const entry = resolveLabCatalogEntry(rows[0]?.metricName ?? seriesKey);
  const unitOf = (row: { unit?: string | null }) => displayLabUnit(row.unit ?? '', entry);
  const listed = [...rows].sort(newestFirst);
  const history: MetricHistory = {
    metric: seriesKey,
    label: series?.label ?? labValueLabel(rows[0]?.metricName ?? seriesKey),
    unit: series?.unit ?? (listed[0] ? unitOf(listed[0]) : ''),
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
        // The chart needs the unrounded number. The text can show 0.001 as "0".
        ...(comparator ? { bound: row.value } : { number: row.value }),
      };
    }),
    ...(series?.mixedUnits ? { unitsNote: mixedUnitsNote([...new Set(series.points.map((p) => p.unit))]) } : null),
  };
  return { history, lab: series };
}

function newestFirst(a: { recordedAt: string; createdAt?: string | null; status?: string }, b: { recordedAt: string; createdAt?: string | null; status?: string }): number {
  return compareStored(b.recordedAt.slice(0, 10), a.recordedAt.slice(0, 10)) || compareStored(String(b.createdAt ?? ''), String(a.createdAt ?? ''))
    || Number(isActive(b)) - Number(isActive(a));
}

// A legacy row with no status is active.
const shownStatus = (row: { status?: string }): HistoryRow['status'] => (isActive(row) ? 'active' : 'entered-in-error');

export function metricHistory(file: RoadmapFile, metric: string, now = new Date().toISOString(), choices: UnitChoices = {}): MetricHistory {
  const excludedFields = planOf(file, now, {})?.excluded ?? [];
  const markers = (medicationAnnotations(medicationChanges(file.medicationHistory))[metric] ?? [])
    .map(({ id, date, label }) => ({ id, day: localDay(new Date(date)), label }));
  if (metric === BLOOD_PRESSURE) return { ...pressureHistory(file, excludedFields), markers };
  const shown = cellUnitFor(file, metric, choices);
  // A version marker carries only a version the record has seen, not a value.
  const rows = [
    ...file.measurements.filter((row) => row.metricType === metric && !(metric in CORE_BLOOD_UNITS)),
    ...file.labValues.filter((row) => isCoreRow(row) && row.metricName === metric && row.unit === CORE_BLOOD_UNITS[metric])
      .map((row) => ({ ...row, metricType: metric })),
  ].filter((row) => !isVersionMarker(row));
  const current = latestActivePerMetric(rows.filter(isActive))[0];
  return {
    metric,
    excluded: excludedFields.some(field => field === METRIC_TO_FIELD[metric]),
    label: METRIC_LABELS[metric] ?? metric,
    unit: cellLabel(metric as MetricType, shown),
    markers,
    rows: [...rows]
      .sort(newestFirst)
      .map((row) => ({
        id: row.id,
        value: rowText(metric as MetricType, row, shown),
        day: row.recordedAt.slice(0, 10),
        status: shownStatus(row),
        current: row.id === current?.id,
        correction: !!row.correctsId,
        [isComparator(row.comparator) ? 'bound' : 'number']: cellFromSI(metric as MetricType, row.value, shown),
      })),
  };
}
