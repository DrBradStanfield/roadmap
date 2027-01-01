import { labTestSeries, type LabValueRow } from './lab-series';
import { BLOOD_TEST_METRICS, METRIC_TO_FIELD } from './mappings';
import { LAB_EGFR } from './plan-rows';
import { type TopicId } from './plan-sections';

export type TopicRow =
  | { kind: 'core'; metric: string }
  | { kind: 'bp' }
  /** Waist-to-height opens the waist page. */
  | { kind: 'whtr' }
  /** Non-HDL opens the total cholesterol page. */
  | { kind: 'nonHdl' }
  | { kind: 'egfr' }
  | { kind: 'lab'; seriesKey: string }
  | { kind: 'deviceHealth' };

export type DerivedRow = 'whtr' | 'nonHdl' | 'egfr';

export interface PlanTopicFacts {
  /** Before the full form is shown, nothing has a topic. */
  formFull: boolean;
  /** A waist-to-height point, the plan's non-HDL tile or its eGFR tile with day and source. */
  derived: Readonly<Record<DerivedRow, boolean>>;
  weightAskedWithHeight: boolean;
  labValues: readonly LabValueRow[];
  /** The client reads sleep and fitness from a device health source. */
  deviceHealth: boolean;
  /** No screening question can be offered or the forms could not be read. */
  screeningNote: boolean;
}

// PSA is asked under prostate screening.
const BLOOD_ROW_METRICS: readonly string[] = BLOOD_TEST_METRICS.filter((m) => m !== 'psa' && METRIC_TO_FIELD[m]);
const LIPID_ROW_METRICS = ['apob', 'ldl', 'total_cholesterol', 'hdl', 'triglycerides', 'lpa'] as const;

const core = (metric: string): TopicRow => ({ kind: 'core', metric });

export const cholesterolRows = (nonHdl: boolean): TopicRow[] =>
  LIPID_ROW_METRICS.flatMap((m) => (m === 'hdl' && nonHdl ? [core(m), { kind: 'nonHdl' } as const] : [core(m)]));

export function metricRows<T>(coreRow: (metric: string) => T, waist: T, pressure: T, egfr: T[], blood: readonly string[], weightAskedWithHeight = false) {
  const withKidney = (metric: string) => metric === 'creatinine' ? [coreRow(metric), ...egfr] : [coreRow(metric)];
  return {
    weight: [waist, ...(weightAskedWithHeight ? [] : [coreRow('weight')]), coreRow('hba1c')],
    bloodPressure: [pressure, ...withKidney('creatinine')] satisfies [T, ...T[]],
    bloodTests: blood.flatMap(withKidney),
  };
}

export function topicRows(facts: PlanTopicFacts): Partial<Record<TopicId, TopicRow[]>> {
  const shows = (row: DerivedRow) => facts.derived[row];
  const egfr: TopicRow[] = shows('egfr') ? [{ kind: 'egfr' }] : [];
  // The day only moves a trend's window. The series keys stay the same.
  const labs = labTestSeries(facts.labValues, new Date(0)).map((r) => r.seriesKey)
    .filter((key) => !(shows('egfr') && key === LAB_EGFR)).map((seriesKey): TopicRow => ({ kind: 'lab', seriesKey }));
  const device: TopicRow[] = facts.deviceHealth ? [{ kind: 'deviceHealth' }] : [];
  const rows = metricRows<TopicRow>(core, shows('whtr') ? { kind: 'whtr' } : core('waist'), { kind: 'bp' }, egfr, BLOOD_ROW_METRICS, facts.weightAskedWithHeight);
  return {
    weight: rows.weight,
    sleep: device,
    fitness: device,
    bloodPressure: rows.bloodPressure,
    cholesterol: cholesterolRows(shows('nonHdl')),
    bloodTests: [...rows.bloodTests, ...labs],
  };
}
