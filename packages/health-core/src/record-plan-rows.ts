import { LAB_EGFR, egfrSubject, type ValueSubject } from './plan-rows';
import { cholesterolRows } from './plan-topics';
import type { StatTile } from './stat-tiles';

export interface PhonePlanRows {
  /** The plan’s BMI under weight. */
  weightTarget: string | null;
  /** Row ids in order. nonHdl is the plan’s non-HDL tile. */
  cholesterol: string[];
  nonHdlOpens: string | null;
  egfrOpens: string | null;
  /** List this lab test nowhere else while the eGFR row shows. */
  egfrHides: string | null;
  /** The page that shows the eGFR value when the row opens creatinine’s page. */
  egfrOnPage: string | null;
  /** Tile keys by row id. */
  tilePages: Record<string, string[]>;
  /** A saved PSA shows in exactly one place. PSA is never graded. */
  listsPsa: boolean;
  /** Whether the add-a-blood-test sheet offers PSA. */
  offersPsa: boolean;
}

type Row = { metric: string; series?: string | null };
type Screenings = {
  psa: { latest: unknown };
  screenings: ReadonlyArray<{ groups: ReadonlyArray<{ id: string; fields: ReadonlyArray<{ kind: string; metric?: string }> }> }>;
  screeningNote: string | null;
};

const showsPsaField = ({ screenings, screeningNote }: Screenings) => screeningNote === null
  && screenings.some((section) => section.groups.some((group) => group.fields.some((f) => f.kind === 'measurement' && f.metric === 'psa')));

/** The caller supplies page ids, including the lab row hidden by eGFR. */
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
