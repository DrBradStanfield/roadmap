// Shared row details and value page destinations for My health.
import { LAB_EGFR, egfrSubject, type ValueSubject } from './plan-rows';
import { cholesterolRows } from './plan-topics';
import type { StatTile } from './stat-tiles';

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
  /** The page the eGFR row opens when that page is not the eGFR's own history (creatinine's, for a calculated eGFR):
   *  it shows the eGFR row's value there, plain (US-77 AC46). Null when the row opens the lab eGFR's page, or shows none. */
  egfrOnPage: string | null;
  /** The tiles each row's page shows, by row id. */
  tilePages: Record<string, string[]>;
  /** Whether Blood tests lists the saved PSA as a plain row (US-77 AC48): a PSA is saved, and no screening question
   *  shown holds its field, so a saved PSA shows in exactly one place. Both clients read it; PSA is never graded. */
  listsPsa: boolean;
  /** Whether the add-a-blood-test sheet offers PSA (US-77 AC48): a PSA is saved, or the prostate screening group is on
   *  screen. */
  offersPsa: boolean;
}

type Row = { metric: string; series?: string | null };
type Screenings = {
  psa: { latest: unknown };
  screenings: ReadonlyArray<{ groups: ReadonlyArray<{ id: string; fields: ReadonlyArray<{ kind: string; metric?: string }> }> }>;
  screeningNote: string | null;
};

/** Whether a screening question shown holds the PSA field, where a saved PSA is entered and shown. */
const showsPsaField = ({ screenings, screeningNote }: Screenings) => screeningNote === null
  && screenings.some((section) => section.groups.some((group) => group.fields.some((f) => f.kind === 'measurement' && f.metric === 'psa')));

/** The plan rows for one screen answer: its My health rows and, while the plan has sections, its tiles.
 *  The caller supplies the page ids, including the lab row hidden by eGFR. */
export function phonePlanRows(data: { labTests: Row[]; egfr: { source: string } | null } & Screenings, tiles: readonly StatTile[], idOf: (subject: ValueSubject) => string): PhonePlanRows {
  const bmi = tiles.find(t => t.key === 'bmi');
  const nonHdl = tiles.some(t => t.key === 'nonHdl');
  const labEgfrHeld = data.labTests.some((r) => r.series === 'lab' && r.metric === LAB_EGFR);
  const opens = data.egfr && egfrSubject(data.egfr.source === 'lab', labEgfrHeld);
  return {
    weightTarget: bmi ? `${bmi.label} ${bmi.value}` : null,
    cholesterol: cholesterolRows(nonHdl).map((r) => (r.kind === 'core' ? r.metric : r.kind)),
    nonHdlOpens: nonHdl ? idOf({ kind: 'core', metric: 'total_cholesterol' }) : null,
    egfrOpens: opens && idOf(opens),
    egfrHides: data.egfr && idOf({ kind: 'lab', seriesKey: LAB_EGFR }),
    egfrOnPage: opens?.kind === 'core' ? idOf(opens) : null,
    tilePages: {
      [idOf({ kind: 'core', metric: 'weight' })]: ['bmi', 'ibw', 'protein'],
      [idOf({ kind: 'core', metric: 'waist' })]: ['whtr'],
      [idOf({ kind: 'core', metric: 'total_cholesterol' })]: ['nonHdl'],
    },
    listsPsa: data.psa.latest !== null && !showsPsaField(data),
    offersPsa: data.psa.latest !== null || (data.screeningNote === null && data.screenings.some((s) => s.groups.some((g) => g.id === 'prostate'))),
  };
}
