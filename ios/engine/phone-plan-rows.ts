// What the iPhone's My health draws from the plan rows (lead SH-PLANROWS): health-core's planRows,
// cholesterolRows and egfrSubject over the screen answer's own rows and tiles, by the phone's row ids
// (`lab:<series>` for a lab test, else the metric). An optional addition to `myData`: the app draws what it is
// given, and an absent field draws none of these rows.
import { LAB_EGFR, TILE_PAGES, egfrSubject, planRows, type ValueSubject } from '../../packages/health-core/src/plan-rows';
import { cholesterolRows } from '../../packages/health-core/src/plan-topics';
import type { StatTile } from '../../packages/health-core/src/stat-tiles';

export interface PhonePlanRows {
  /** The line under weight, the plan's BMI ("BMI 26.3"); null for none. */
  weightTarget: string | null;
  /** Cholesterol's rows in order, by row id; `nonHdl` is the plan's non-HDL tile. */
  cholesterol: string[];
  /** The row non-HDL opens. */
  nonHdlOpens: string | null;
  /** The row the eGFR row opens; null when no eGFR row shows. */
  egfrOpens: string | null;
  /** The lab test the eGFR row stands for, listed nowhere else while it shows. */
  egfrHides: string | null;
  /** The tiles each row's page shows, by row id. */
  tilePages: Record<string, string[]>;
}

/** The pages the phone shows tiles on: TILE_PAGES' rows that the phone's tiles reach (record-tiles.ts), as the
 *  phone has drawn them. The web shows more (hba1c, creatinine, the lab eGFR, ApoB, LDL, Lp(a)). */
const PHONE_TILE_PAGES = ['weight', 'waist', 'total_cholesterol'] as const;

const idOf = (subject: ValueSubject) => (subject.kind === 'lab' ? `lab:${subject.seriesKey}` : subject.kind === 'core' ? subject.metric : 'blood_pressure');

type Row = { metric: string; series?: string | null };

/** The plan rows for one screen answer: its My health rows and, while the plan has sections, its tiles. */
export function phonePlanRows(data: { labTests: Row[]; egfr: { source: string } | null }, tiles: readonly StatTile[]): PhonePlanRows {
  const rows = planRows({ tiles, series: { egfr: [], whtr: [] }, egfrCurrent: null, labEgfrHeld: false, totalCholesterolDay: null });
  const labEgfrHeld = data.labTests.some((r) => r.series === 'lab' && r.metric === LAB_EGFR);
  return {
    weightTarget: rows.weightTarget,
    cholesterol: cholesterolRows(rows.nonHdl !== null).map((r) => (r.kind === 'core' ? r.metric : r.kind)),
    nonHdlOpens: rows.nonHdl && idOf(rows.nonHdl.subject),
    egfrOpens: data.egfr && idOf(egfrSubject(data.egfr.source === 'lab', labEgfrHeld)),
    egfrHides: data.egfr && `lab:${LAB_EGFR}`,
    tilePages: Object.fromEntries(PHONE_TILE_PAGES.map((page) => [page, [...TILE_PAGES[page]]])),
  };
}
