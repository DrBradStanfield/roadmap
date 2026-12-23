import type { RoadmapFile } from './roadmap-file';
import { latestActivePerMetric } from './measurement-history';
import { currentValueRows } from './blood-tests';
import { formsOf, type FormsView } from './record-forms';
import { BLOOD_TEST_METRICS, METRIC_LABELS, VITAL_METRICS } from './mappings';
import { vo2MaxBandsFor, type Vo2MaxBandsRow } from './vo2max-bands';
import { calculateAge } from './calc-basic';
import { labTestSeries } from './lab-series';
import { dayReadings, pressureReadings, trendReadings, type DayReading } from './day-readings';
import { isAlcoholAnswer, type AlcoholAnswer } from './types';
import { ALCOHOL_OPTIONS, ALCOHOL_UNANSWERED } from './alcohol-question-words';
import { readableView, unreadableNote } from './readable-rows';
import type { PlanInputs } from './plan-inputs';
import { LPA_UNITS, UNIT_DEFS, type LpaUnit, type MetricType, type UnitSystem } from './units';
import { cmToFeetInches, formatDisplayValue, formatHeightDisplay, getDisplayLabel } from './units-display';
import { BLOOD_PRESSURE, pressureHistory } from './record-pressure-history';
import { cellUnitFor, lpaUnitOf, SWITCHABLE, unitsOf, type UnitChoices } from './record-display-units';
import { cellFromSI, cellLabel, cellRange, isCellMetric, rangeMessage, type CellUnit } from './cell-unit';
import { formatValue } from './lab-limits';
import { rowText } from './record-derived-rows';

export interface MyDataRow {
  metric: string;
  label: string;
  unit: string;
  /** `value` includes any comparator symbol (e.g. "> 60"). */
  latest: { id: string; value: string; day: string } | null;
  /** Recent exact values, oldest first, in display units (limits omitted; systolic only for BP). */
  trend: number[];
  /** True when this metric has a per-row Metric/US toggle. */
  switchable: boolean;
  /** Printed reference range. Null on core rows or when none was reported. */
  target: string | null;
  /** Newest earlier day’s active value in the same units. */
  previous: string | null;
  /** For lab rows `metric` is the series key. Use lab history and adds regardless of its name. */
  series?: 'lab';
}

export interface MyData {
  unitSystem: UnitSystem;
  /** The record’s choice or the unit system’s default. */
  lpaUnit: LpaUnit;
  /** Erase count across devices. A rise restarts the phone’s questions. */
  eraseEpoch: number;
  /** Count-only notice of unreadable entries left in the file; never includes their contents. */
  unreadableNote: string | null;
  profile: {
    sex: 'male' | 'female' | null;
    birthYear: number | null;
    birthMonth: number | null;
    height: string | null;
    heightUnit: string;
    feetInches: { feet: number; inches: number } | null;
    heightText: string | null;
    /** Null for unanswered or unrecognized values. */
    alcohol: AlcoholAnswer | null;
  };
  vitals: MyDataRow[];
  bloodTests: MyDataRow[];
  psa: MyDataRow;
  labTests: MyDataRow[];
  /** FRIEND 2022 bands by sex and age. `p20` is the Low line, Apple's from age 60.
   * Null without sex or age or outside ages 20 through 89. */
  vo2Bands: Vo2MaxBandsRow | null;
  /** Input validation bounds (not clinical targets) keyed by metric and unit. */
  inputRanges: Record<string, Record<string, { min: number; max: number; minExclusive?: boolean; above?: string; below?: string }>>;
  alcoholAnswers: { unanswered: string; options: ReadonlyArray<{ value: AlcoholAnswer; label: string }> };
}

export function profileRows(file: RoadmapFile, now: string) {
  const system = unitsOf(file);
  const { sex, birthYear, birthMonth, heightCm } = file.profile;
  return {
    profile: {
      sex: sex ?? null,
      birthYear: birthYear ?? null,
      birthMonth: birthMonth ?? null,
      height: heightCm == null ? null : formatDisplayValue('height', heightCm, system),
      heightUnit: getDisplayLabel('height', system),
      feetInches: heightCm == null || system !== 'conventional' ? null : cmToFeetInches(heightCm),
      heightText: heightCm == null ? null : formatHeightDisplay(heightCm, system),
      alcohol: isAlcoholAnswer(file.profile.alcohol) ? file.profile.alcohol : null,
    },
    vo2Bands: sex && birthYear !== undefined ? vo2MaxBandsFor(sex, calculateAge(birthYear, birthMonth ?? 1, new Date(now))) : null,
  };
}

export function myData(file: RoadmapFile, now = new Date().toISOString(), choices: UnitChoices = {}, derived?: PlanInputs): MyData & FormsView {
  const system = unitsOf(file);
  const { profile, vo2Bands } = profileRows(file, now);
  const values = currentValueRows(file);
  const current = new Map(latestActivePerMetric(values).map((row) => [row.metricType, row]));
  const days = dayReadings(values);
  const trendOf = (metric: string) => trendReadings(days.get(metric) ?? [], new Date(now), true)
    .map((reading) => cellFromSI(metric as MetricType, reading.value, cellUnitFor(file, metric, choices)));
  const row = (metric: string): MyDataRow => {
    const latest = current.get(metric);
    const shown = cellUnitFor(file, metric, choices);
    const day = latest?.recordedAt.slice(0, 10);
    const before = day && days.get(metric)?.find((reading) => reading.day < day);
    return {
      metric,
      label: METRIC_LABELS[metric] ?? metric,
      unit: cellLabel(metric as MetricType, shown),
      latest: latest
        ? { id: latest.id, value: rowText(metric as MetricType, latest, shown), day: latest.recordedAt.slice(0, 10) }
        : null,
      trend: trendOf(metric),
      switchable: SWITCHABLE.has(metric),
      target: null,
      previous: before ? rowText(metric as MetricType, before, shown) : null,
    };
  };
  return {
    unitSystem: system,
    lpaUnit: lpaUnitOf(file),
    eraseEpoch: file.meta.eraseEpoch ?? 0,
    unreadableNote: unreadableNote(readableView(file).count),
    profile,
    vitals: [...VITAL_METRICS.filter((metric) => metric !== 'systolic_bp' && metric !== 'diastolic_bp').map(row), pressureRow(file, now)],
    bloodTests: BLOOD_TEST_METRICS.filter((metric) => metric !== 'psa').map(row),
    psa: row('psa'),
    labTests: labTestRows(file, now),
    vo2Bands,
    inputRanges: Object.fromEntries((Object.keys(UNIT_DEFS) as MetricType[]).map((metric) => [metric, Object.fromEntries(
      [...(['si', 'conventional'] as const), ...(metric === 'lpa' ? LPA_UNITS : [])].map((unit) => [unit, { ...cellRange(metric, unit), ...typedRangeWords(metric, unit) }]),
    )])),
    alcoholAnswers: { unanswered: ALCOHOL_UNANSWERED, options: ALCOHOL_OPTIONS },
    ...formsOf(file, now, derived),
  };
}

export const refusesTypedRange = (metric: string): metric is MetricType => metric !== 'psa' && isCellMetric(metric);

function typedRangeWords(metric: MetricType, unit: CellUnit): { above: string; below: string } | null {
  return metric !== 'height' && refusesTypedRange(metric) ? { above: rangeMessage(metric, unit, 'above'), below: rangeMessage(metric, unit, 'below') } : null;
}

function pressureRow(file: RoadmapFile, now: string): MyDataRow {
  // Only complete days count. The latest id must match that day’s history row.
  const readings = pressureReadings(file.measurements);
  const [newest, previous] = readings;
  const { label, unit, rows } = pressureHistory({ ...file, measurements: file.measurements.filter((row) => row.recordedAt.slice(0, 10) === newest?.day) }, []);
  const text = (r: DayReading) => `${formatValue('systolic_bp', r.value, 'si', r.comparator)}/${formatValue('diastolic_bp', r.dia!.value, 'si', r.dia!.comparator)}`;
  const id = newest && (rows.find((row) => row.status === 'active' && row.day === newest.day)?.id ?? `${newest.day}:${newest.id}+${newest.dia!.id}`);
  return {
    metric: BLOOD_PRESSURE, label, unit,
    latest: newest ? { id: id!, value: text(newest), day: newest.day } : null,
    trend: trendReadings(readings, new Date(now), true).map((reading) => reading.value),
    switchable: false,
    target: null,
    previous: previous ? text(previous) : null,
  };
}

function labTestRows(file: RoadmapFile, now: string): MyDataRow[] {
  return labTestSeries(file.labValues, new Date(now)).map(({ seriesKey, label, unit, latest, previous, target, trend }) => ({
    metric: seriesKey, series: 'lab', label, unit, latest, trend, switchable: false, target: target ?? null, previous,
  }));
}
