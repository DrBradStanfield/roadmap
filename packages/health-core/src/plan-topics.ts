import { labTestSeries, type LabValueRow } from './lab-series';
import { BLOOD_TEST_METRICS, METRIC_TO_FIELD } from './mappings';
import { LAB_EGFR } from './plan-rows';
import { type TopicId } from './plan-sections';

/** A row a topic draws. The client draws its value; this names which row, by key. */
export type TopicRow =
  | { kind: 'core'; metric: string }
  | { kind: 'bp' }
  /** Waist-to-height (`whtrSeries`), opening the waist's page. */
  | { kind: 'whtr' }
  /** Non-HDL (the plan's tile), opening total cholesterol's page. */
  | { kind: 'nonHdl' }
  /** The plan's one eGFR row (US-73 AC7). */
  | { kind: 'egfr' }
  /** A lab test beyond the core ones, by its series key (`labTestSeries`). */
  | { kind: 'lab'; seriesKey: string }
  /** The device health source's rows for Sleep or Fitness (Apple Health on the iPhone). */
  | { kind: 'deviceHealth' };

/** A row worked out from other rows. Its inputs' rows are always listed, so it shows when its value does. */
export type DerivedRow = 'whtr' | 'nonHdl' | 'egfr';

/** What the client knows that decides the layout: facts about the record and the device, no platform. */
export interface PlanTopicFacts {
  /** The form is drawn in full (web `fullForm`); before it nothing has a topic. */
  formFull: boolean;
  /** Which derived values exist: a waist-to-height point (`whtrSeries`), the plan's non-HDL tile,
   *  the plan's eGFR tile with its day and source. */
  derived: Readonly<Record<DerivedRow, boolean>>;
  /** Onboarding asks the weight beside the height, so the weight row waits. */
  weightAskedWithHeight: boolean;
  /** The record's lab values; the lab-test rows are `labTestSeries`' series. */
  labValues: readonly LabValueRow[];
  /** The client reads sleep and fitness from a device health source. */
  deviceHealth: boolean;
  /** The client shows a screening note (no screening question can be offered, or the forms could not be read). */
  screeningNote: boolean;
}

/** The core blood tests, in the grid's order (PSA is asked under prostate screening); the web's `BLOOD_ROWS`. */
const BLOOD_ROW_METRICS: readonly string[] = BLOOD_TEST_METRICS.filter((m) => m !== 'psa' && METRIC_TO_FIELD[m]);
const LIPID_ROW_METRICS = ['apob', 'ldl', 'total_cholesterol', 'hdl', 'triglycerides', 'lpa'] as const;

const core = (metric: string): TopicRow => ({ kind: 'core', metric });

/** Cholesterol's rows: the lipids in order, non-HDL after HDL when the plan works it out. */
export const cholesterolRows = (nonHdl: boolean): TopicRow[] =>
  LIPID_ROW_METRICS.flatMap((m) => (m === 'hdl' && nonHdl ? [core(m), { kind: 'nonHdl' } as const] : [core(m)]));

/** Each topic's rows (US-62 AC21). */
export function topicRows(facts: PlanTopicFacts): Partial<Record<TopicId, TopicRow[]>> {
  const shows = (row: DerivedRow) => facts.derived[row];
  const egfr: TopicRow[] = shows('egfr') ? [{ kind: 'egfr' }] : [];
  // Which series, not their trends: the day only moves a trend's window.
  const labs = labTestSeries(facts.labValues, new Date(0)).map((r) => r.seriesKey)
    .filter((key) => !(shows('egfr') && key === LAB_EGFR)).map((seriesKey): TopicRow => ({ kind: 'lab', seriesKey }));
  const device: TopicRow[] = facts.deviceHealth ? [{ kind: 'deviceHealth' }] : [];
  return {
    weight: [shows('whtr') ? { kind: 'whtr' } : core('waist'), ...(facts.weightAskedWithHeight ? [] : [core('weight')]), core('hba1c')],
    sleep: device,
    fitness: device,
    bloodPressure: [{ kind: 'bp' }, core('creatinine'), ...egfr],
    cholesterol: cholesterolRows(shows('nonHdl')),
    bloodTests: [...BLOOD_ROW_METRICS.flatMap((m) => (m === 'creatinine' ? [core(m), ...egfr] : [core(m)])), ...labs],
  };
}
