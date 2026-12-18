import { computeRecordPlan, type RecordPlan } from './record-plan';
import type { RoadmapFile } from './roadmap-file';
import { derivePlanInputs, type PlanInputs, type PlanLab } from './plan-inputs';
import { planSections, topicSections, type PlanSection, type TopicLayout } from './plan-sections';
import type { StatTile } from './stat-tile-about';
import type { UsPlanSection } from './us-products';
import { myData } from './record-rows';
import { phonePlanRows } from './record-plan-rows';
import { screeningResultQuestions, screeningResults } from './screening-test-sheet';
import { screeningHistories } from './record-screening-history';
import { recordTiles } from './record-tiles';
import type { UnitChoices } from './record-display-units';
import { knownMinorOf } from './calc-basic';
import { withAppAlcoholQuestion } from './alcohol-question-words';
import { placeQuestionCards } from './library/question-cards';

/** A record that cannot be planned: no usable height, as health-core's full plan refuses it too. */
export class RecordPlanError extends Error {
  // Keep the prefix in the phone's serialized error and in planJson failures.
  override name = 'PlanError';
}

/** The record plan for a record (health-core computeRecordPlan, US-77), or a RecordPlanError. */
export function recordPlanOf(file: RoadmapFile, nowIso: string, choices: UnitChoices, derived?: PlanInputs, labs?: PlanLab[]): RecordPlan {
  const plan = computeRecordPlan(file, new Date(nowIso), choices, derived, labs);
  if (!plan) throw new RecordPlanError('This record has no usable height');
  return plan;
}

/** The question cards and where each sits: `layout` is the screen's plan.topics, none when the plan or its layout
 *  could not be made, and then no card sits among plan cards. A known minor is told by the birth data alone, so it
 *  holds with no plan too. Undefined only when even the birth data cannot be read; the app then shows no question row. */
function questionsOf(file: RoadmapFile, nowIso: string, layout: TopicLayout | undefined, derived: PlanInputs | undefined) {
  try {
    const now = new Date(nowIso);
    const minor = knownMinorOf((derived ?? derivePlanInputs(file, now)).inputs, now);
    return placeQuestionCards((topic) => layout?.sections.find((section) => section.topic === topic)?.cards ?? [], minor);
  } catch {
    return undefined;
  }
}

/** The caller supplies its navigation ids, document presentation and product selection.
 *  The phone also reports elapsed plan time and a migrated copy of the original record. */
export interface RecordScreenOptions<Documents> {
  idOf: Parameters<typeof phonePlanRows>[2];
  documentShelf: (file: RoadmapFile) => Documents;
  /** Session wording for the reduce-alcohol card, when present. */
  alcoholQuestion?: Parameters<typeof withAppAlcoholQuestion>[1];
  products: ((sections: readonly PlanSection[], measures: RecordPlan['measures']) => UsPlanSection[] | null) | null;
  /** Same record, day and units. A form edit can reuse the saved histories. */
  prepared?: {
    profile: RoadmapFile['profile'];
    derived: PlanInputs;
    labs: PlanLab[];
    rows: ReturnType<typeof myData>;
    screeningHistory: ReturnType<typeof screeningHistories>;
  };
  startTimer?: () => () => number;
  movedRecord?: () => string | null;
}

export function buildRecordScreen<Documents>(
  file: RoadmapFile, nowIso: string, choices: UnitChoices,
  { idOf, documentShelf, alcoholQuestion, products, prepared, startTimer, movedRecord }: RecordScreenOptions<Documents>,
) {
  if (prepared) file = { ...file, profile: prepared.profile };
  let view: { sections: PlanSection[]; tiles: StatTile[]; usProducts?: UsPlanSection[]; topics?: TopicLayout; screeningViews: RecordPlan['screeningViews']; ms?: number } | { error: string; planError: boolean };
  // The plan and My data's screening questions read the same inputs, derived once (US-25 AC58).
  let derived: PlanInputs | undefined;
  try {
    const elapsed = startTimer?.();
    derived = prepared?.derived ?? derivePlanInputs(file, new Date(nowIso));
    const plan = recordPlanOf(file, nowIso, choices, derived, prepared?.labs);
    let tiles: StatTile[] = [];
    try {
      tiles = recordTiles(plan, choices);
    } catch {
      // tiles stay empty
    }
    const sections = planSections(alcoholQuestion === undefined
      ? plan.suggestions
      : withAppAlcoholQuestion(plan.suggestions, alcoholQuestion));
    const usProducts = products?.(sections, plan.measures);
    // Dr Brad's screening views: the same fixed notes on every plan, drawn after their screening's cards (US-77).
    view = { sections, tiles, ...(usProducts && { usProducts }), screeningViews: plan.screeningViews, ...(elapsed && { ms: elapsed() }) };
  } catch (error) {
    view = { error: String(error), planError: error instanceof RecordPlanError };
  }
  // The letters and scan results at My health's foot ride on myData (US-73 AC12, documents.ts).
  // And each screening's tests, newest first (record-screening-history.ts).
  // And the rows My health builds from the plan, by the phone's row ids (record-plan-rows.ts).
  const rows = prepared?.rows ?? myData(file, nowIso, choices, derived);
  const data = {
    ...rows, documents: documentShelf(file), screeningHistory: prepared?.screeningHistory ?? screeningHistories(file), screeningResults: screeningResults(), screeningResultQuestions: screeningResultQuestions(),
    planRows: phonePlanRows(rows, 'sections' in view ? view.tiles : [], idOf),
  };
  if ('sections' in view) {
    try {
      view.topics = topicSections(view.usProducts ?? view.sections, data);
    } catch {
      // no topics: the app draws the sections
    }
  }
  const moved = movedRecord?.();
  const questions = questionsOf(file, nowIso, 'sections' in view ? view.topics : undefined, derived);
  return { myData: data, plan: { ...view, ...(questions && { questions }) }, ...(moved ? { movedRecord: moved } : null) };
}

export type RecordScreen<Documents> = ReturnType<typeof buildRecordScreen<Documents>>;
