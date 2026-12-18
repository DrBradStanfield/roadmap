// My health and Settings rows for the iPhone engine today and the web next (US-25 AC5).
// Show the latest active values in the user's units, with their dates and input ranges.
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

/** One row of Vitals or Blood tests: the current value, if any, in the user's units, plain: no grade, colour, target or
 *  cut-off; a lab test keeps the range its report printed (the record profile, US-77 AC7). */
export interface MyDataRow {
  metric: string;
  label: string;
  unit: string;
  /** `value` reads a lab limit with its symbol, "> 60" (US-12 AC20). */
  latest: { id: string; value: string; day: string } | null;
  /** The recent days' exact values (`trends`), oldest first, in the user's units; a limit is no point on it (US-12 AC20). Unlike the web's
   *  Trend sparkline (BloodTestTimeline.tsx), which draws the full series, iOS shows only
   *  recent data, as Apple Health does (US-25 AC17f). Blood pressure's is its systolic half. */
  trend: number[];
  /** Whether this test has its own Metric/US choice, as the web's unit chip (not Lp(a), height or blood pressure). */
  switchable: boolean;
  /** A lab test's printed range ("Ref 3.5-5.0"), as the report gave it; null on a core row and when the report printed
   *  none (US-77 AC7). */
  target: string | null;
  /** The value before the latest, in the same units: the newest earlier day's active value, the
   *  web's "(74)" (US-62 AC8); null with fewer than two days. */
  previous: string | null;
  /** "lab" on a lab test's row (US-25 AC25): the page, its history and its adds are the lab test's,
   *  whatever its name. Absent on a core metric's row. */
  series?: 'lab';
}

export interface MyData {
  unitSystem: UnitSystem;
  /** Lp(a)'s unit, the web's three-unit control (US-05 AC2): the record's choice, else the units' default. */
  lpaUnit: LpaUnit;
  /** How many times the record was erased, anywhere: a rise starts the phone's questions again (US-54 AC7). */
  eraseEpoch: number;
  /** US-65: the one line saying how many entries this engine could not read and left
   *  in the file; null when there are none. The count only, never what they hold. */
  unreadableNote: string | null;
  profile: {
    sex: 'male' | 'female' | null;
    birthYear: number | null;
    birthMonth: number | null;
    height: string | null;
    heightUnit: string;
    /** A US height's whole feet and inches, for the wheels; null in metric or with no height. */
    feetInches: { feet: number; inches: number } | null;
    /** The height as the web's About you prints it, 5'10" or 178 cm (formatHeightDisplay, US-25 AC45); null with none. */
    heightText: string | null;
    /** "Do you drink alcohol?" (US-60): null when not answered, or a value this engine does not know. */
    alcohol: AlcoholAnswer | null;
  };
  vitals: MyDataRow[];
  bloodTests: MyDataRow[];
  /** PSA, asked for under prostate screening (US-25 AC8). */
  psa: MyDataRow;
  /** The lab tests beyond the core ones, one row per series as the web's Blood tests rows list them
   *  (MyDataRows.tsx labRows, US-62 AC8): catalogue label, the printed "Ref …" range, the newest value
   *  as reported and the one before it, unless the series mixes units. `metric` is the series key. */
  labTests: MyDataRow[];
  /** The VO2 max bands' row for the person's sex and age today (US-56 AC8, FRIEND 2022); null
   *  without both, under 20 or at 90 and over. `p20` is the Low line: from 60, Apple's
   *  (APPLE_LOW_FROM_60), with the bands, labels and note the app draws (AC16). No VO2 max goes in (AC1). */
  vo2Bands: Vo2MaxBandsRow | null;
  /** Each metric's input range (`cellRange`) by unit: "si", "conventional", and Lp(a)'s own
   *  three. What a typed "1,234" is read against (US-02 AC7); input bounds, not targets. With the
   *  words a number past each end is refused with, where `add` and `correct` refuse it (US-02 AC19). */
  inputRanges: Record<string, Record<string, { min: number; max: number; minExclusive?: boolean; above?: string; below?: string }>>;
  /** About you's Alcohol choices and its unanswered word, the web's (health-core ALCOHOL_OPTIONS, lead M22). */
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
      // A cleared height is a stamped null (US-10 AC9): no height, like an absent one.
      height: heightCm == null ? null : formatDisplayValue('height', heightCm, system),
      heightUnit: getDisplayLabel('height', system),
      feetInches: heightCm == null || system !== 'conventional' ? null : cmToFeetInches(heightCm),
      heightText: heightCm == null ? null : formatHeightDisplay(heightCm, system),
      alcohol: isAlcoholAnswer(file.profile.alcohol) ? file.profile.alcohol : null,
    },
    vo2Bands: sex && birthYear !== undefined ? vo2MaxBandsFor(sex, calculateAge(birthYear, birthMonth ?? 1, new Date(now))) : null,
  };
}

/** My health's rows and forms for `file` at `now`, in the phone's units. */
export function myData(file: RoadmapFile, now = new Date().toISOString(), choices: UnitChoices = {}, derived?: PlanInputs): MyData & FormsView {
  const system = unitsOf(file);
  const { profile, vo2Bands } = profileRows(file, now);
  const values = currentValueRows(file);
  const current = new Map(latestActivePerMetric(values).map((row) => [row.metricType, row]));
  const days = dayReadings(values);
  // As Apple Health, the recent days' exact values (US-25 AC17f), in the user's units; a limit is no point (US-12 AC20).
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
    // Blood pressure is one row, as the web's shows it: the newest complete reading (US-07 AC30).
    vitals: [...VITAL_METRICS.filter((metric) => metric !== 'systolic_bp' && metric !== 'diastolic_bp').map(row), pressureRow(file, now)],
    // PSA is asked for under prostate screening on the web, not with the blood tests.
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

/** The phone shows the same words as `typedRangeRefusal` in ios/engine/my-data.ts
 *  while the user types a number outside the range (US-02 AC19). Height has its own wording. */
function typedRangeWords(metric: MetricType, unit: CellUnit): { above: string; below: string } | null {
  return metric !== 'height' && refusesTypedRange(metric) ? { above: rangeMessage(metric, unit, 'above'), below: rangeMessage(metric, unit, 'below') } : null;
}

/** The Vitals row for blood pressure: the newest complete reading and the one before it, the plan's and
 *  the web's (`pressureReadings`, US-07 AC30); a half day is no reading. As read: "< 125/78" (US-12 AC20). */
function pressureRow(file: RoadmapFile, now: string): MyDataRow {
  const readings = pressureReadings(file.measurements);
  const [newest, previous] = readings;
  // Only that day's rows are replayed: its row is the same, without ten years of other days (US-25 AC58).
  const { label, unit, rows } = pressureHistory({ ...file, measurements: file.measurements.filter((row) => row.recordedAt.slice(0, 10) === newest?.day) }, []);
  const text = (r: DayReading) => `${formatValue('systolic_bp', r.value, 'si', r.comparator)}/${formatValue('diastolic_bp', r.dia!.value, 'si', r.dia!.comparator)}`;
  // Its id: the value page's row for that day.
  const id = newest && (rows.find((row) => row.status === 'active' && row.day === newest.day)?.id ?? `${newest.day}:${newest.id}+${newest.dia!.id}`);
  return {
    metric: BLOOD_PRESSURE, label, unit,
    latest: newest ? { id: id!, value: text(newest), day: newest.day } : null,
    // As Apple Health, the recent days' exact values; a limit is no point (US-25 AC17f, US-12 AC20).
    trend: trendReadings(readings, new Date(now), true).map((reading) => reading.value),
    switchable: false,
    target: null,
    previous: previous ? text(previous) : null,
  };
}

/** The lab tests beyond the core ones: health-core's `labTestSeries`, in this row's shape, with the
 *  report's printed range; never graded. A limit reads with its symbol. */
function labTestRows(file: RoadmapFile, now: string): MyDataRow[] {
  return labTestSeries(file.labValues, new Date(now)).map(({ seriesKey, label, unit, latest, previous, target, trend }) => ({
    metric: seriesKey, series: 'lab', label, unit, latest, trend, switchable: false, target: target ?? null, previous,
  }));
}
