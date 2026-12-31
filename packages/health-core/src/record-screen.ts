import { recordAlerts } from './record-alerts';
import { healthLayout, type HealthLayout } from './health-layout';
import { rawDose } from './mappings';
import { recordPlanWithKidney, type RecordPlan } from './record-plan';
import type { RoadmapFile } from './roadmap-file';
import { derivePlanInputs, labEgfrOf, type PlanInputs } from './plan-inputs';
import { savedDoseMg } from './chat-edit-dose';
import { planSections, TOPICS, topicSections, type PlanSection, type TopicLayout } from './plan-sections';
import type { StatTile } from './stat-tile-about';
import { shownSupplements, supplementMenu, type DrinkWarningRecord, type SupplementMenu } from './supplement-list';
import type { Suggestion } from './types';
import type { projectRecordDraft, RecordDraft } from './record-draft';
import { egfrRow } from './record-derived-rows';
import { recordMedicationForm } from './record-medication-form';
import { recordMedicineRows } from './record-medicine-rows';
import { potassiumRaisingMedicineRecorded } from './potassium-medicines';
import { recordScreeningForms } from './record-screening-form';
import { myData, profileRows } from './record-rows';
import { phonePlanRows } from './record-plan-rows';
import { screeningResultQuestions, screeningResults } from './screening-test-sheet';
import { reminderRows } from './record-reminders';
import { screeningHistories } from './record-screening-history';
import { recordTiles } from './record-tiles';
import type { UnitChoices } from './record-display-units';
import { knownMinorOf } from './calc-basic';
import { withAppAlcoholQuestion } from './alcohol-question-words';
import { placeQuestionCards } from './library/question-cards';

export class RecordPlanError extends Error {
  // Keep the prefix in the phone's serialized error and in planJson failures.
  override name = 'PlanError';
}

export function recordPlanOf(file: RoadmapFile, nowIso: string, choices: UnitChoices, derived?: PlanInputs): RecordPlan {
  return recordPlanParts(file, nowIso, choices, derived).plan;
}

function recordPlanParts(file: RoadmapFile, nowIso: string, choices: UnitChoices, derived?: PlanInputs) {
  const now = new Date(nowIso);
  const parts = recordPlanWithKidney(file, now, choices, derived ?? derivePlanInputs(file, rawDose, now));
  if (!parts) throw new RecordPlanError('This record has no usable height');
  return parts;
}

// A known minor is determined from birth data even without a plan.
// Undefined means the app shows no question row.
function questionsOf(file: RoadmapFile, nowIso: string, layout: TopicLayout | undefined, derived: PlanInputs | undefined) {
  try {
    const now = new Date(nowIso);
    const minor = knownMinorOf((derived ?? derivePlanInputs(file, rawDose, now)).inputs, now);
    return placeQuestionCards((topic) => layout?.sections.find((section) => section.topic === topic)?.cards ?? [], minor);
  } catch {
    return undefined;
  }
}

export interface RecordScreenOptions<Documents> {
  idOf: Parameters<typeof phonePlanRows>[2];
  documentShelf: (file: RoadmapFile) => Documents;
  // Session wording for the reduce-alcohol card.
  alcoholQuestion?: Parameters<typeof withAppAlcoholQuestion>[1];
  // Supply products only when the caller may show them. A null result gives the generic list.
  supplementMenu?: ((suggestions: readonly Suggestion[], measures: RecordPlan['measures'], drinkWarning: DrinkWarningRecord) => SupplementMenu | null) | null;
  startTimer?: () => () => number;
  movedRecord?: () => string | null;
}

const state = Symbol('record screen');
type ProjectedDraft = ReturnType<typeof projectRecordDraft>;
type AssemblyOptions = Omit<RecordScreenOptions<unknown>, 'documentShelf'>;

export function prepareRecordScreen<Documents>(
  file: RoadmapFile, nowIso: string, choices: UnitChoices,
  { documentShelf, startTimer }: Pick<RecordScreenOptions<Documents>, 'documentShelf' | 'startTimer'>,
) {
  choices = { ...choices };
  const now = new Date(nowIso);
  let saved: (PlanInputs & Partial<Pick<RecordPlan, 'labs'>>) | undefined;
  let failure: unknown;
  let inputMs = 0;
  try {
    const elapsed = startTimer?.();
    saved = derivePlanInputs(file, savedDoseMg, now);
    inputMs = elapsed?.() ?? 0;
  } catch (error) {
    failure = error;
  }
  let lab: ReturnType<typeof labEgfrOf> | undefined;
  const rows = myData(file, nowIso, choices, saved);
  const fixed = {
    documents: documentShelf(file), screeningHistory: screeningHistories(file),
    screeningResults: screeningResults(), screeningResultQuestions: screeningResultQuestions(),
    topicLabels: TOPICS,
  };
  return {
    [state]: { file, nowIso, now, choices, saved, failure, inputMs, rows, fixed },
    project: (projector: typeof projectRecordDraft, draft: RecordDraft) => {
      if (!saved) return undefined;
      if (lab === undefined) lab = labEgfrOf(file.labValues);
      return projector(file, saved, lab, now, draft);
    },
  };
}

type Prepared<Documents> = ReturnType<typeof prepareRecordScreen<Documents>>;

function draftRows<Documents>({ file, nowIso, now, choices, saved, rows }: Prepared<Documents>[typeof state],
  { profile, derived, medications }: ProjectedDraft) {
  const shown = { ...file, profile };
  const base = derived.unitSystem === saved?.unitSystem ? rows : myData(shown, nowIso, choices, derived);
  const sameAgeAndSex = profile.sex === file.profile.sex && profile.birthYear === file.profile.birthYear
    && profile.birthMonth === file.profile.birthMonth;
  return {
    ...base, ...profileRows(shown, nowIso), egfr: sameAgeAndSex ? rows.egfr : egfrRow(shown, nowIso),
    ...recordScreeningForms(shown, now, derived),
    ...(medications && { medications: recordMedicationForm(derived.medications), medicines: recordMedicineRows(medications) }),
  };
}

export function assembleRecordScreen<Documents>(
  prepared: Prepared<Documents>, draft: ProjectedDraft | undefined,
  { idOf, alcoholQuestion, supplementMenu: productMenu, startTimer, movedRecord }: AssemblyOptions,
) {
  const { file, nowIso, choices, saved, inputMs, fixed } = prepared[state];
  const derived = draft ? { ...draft.derived, labs: saved?.labs } : saved;
  let view: { sections: PlanSection[]; tiles: StatTile[]; topics?: TopicLayout; screeningViews: RecordPlan['screeningViews']; ms?: number } | { error: string; planError: boolean };
  let current: RecordPlan | null = null;
  let menu: SupplementMenu | undefined;
  try {
    if (!derived) throw prepared[state].failure;
    const elapsed = startTimer?.();
    // Validate height before deriving labs, then cache labs on saved for drafts.
    const { plan, eGFR, highPotassium } = recordPlanParts(file, nowIso, choices, derived);
    current = plan;
    if (saved) saved.labs = plan.labs;
    let tiles: StatTile[] = [];
    try {
      tiles = recordTiles(plan, choices);
    } catch {
    }
    const sections = planSections(alcoholQuestion === undefined
      ? plan.suggestions
      : withAppAlcoholQuestion(plan.suggestions, alcoholQuestion));
    const suggestions = sections.flatMap((section) => section.cards.flatMap((card) => card.suggestions));
    menu = productMenu?.(suggestions, plan.measures, { eGFR, highPotassium, potassiumMedicine: potassiumRaisingMedicineRecorded(file, nowIso) }) ?? supplementMenu(suggestions);
    view = { sections, tiles, screeningViews: plan.screeningViews, ...(elapsed && { ms: inputMs + elapsed() }) };
  } catch (error) {
    view = { error: String(error), planError: error instanceof RecordPlanError };
  }
  const rows = draft ? draftRows(prepared[state], draft) : prepared[state].rows;
  const data = {
    ...rows, ...fixed,
    ...reminderRows(file, prepared[state].now, current, rows.screenings),
    supplements: menu ? { ...rows.supplements, list: shownSupplements(menu, file.supplements) } : rows.supplements,
    planRows: phonePlanRows(rows, 'sections' in view ? view.tiles : [], idOf),
  };
  if ('sections' in view) {
    try {
      view.topics = topicSections(view.sections, data);
    } catch {
    }
  }
  const moved = movedRecord?.();
  const questions = questionsOf(file, nowIso, 'sections' in view ? view.topics : undefined, derived);
  const alerts = derived ? recordAlerts(derived, prepared[state].now) : [];
  return {
    myData: data, plan: { ...view, ...(questions && { questions }) }, ...(moved ? { movedRecord: moved } : null),
    ...(alerts.length > 0 && { alerts }),
  };
}

export function buildRecordScreen<Documents>(
  file: RoadmapFile, nowIso: string, choices: UnitChoices, options: RecordScreenOptions<Documents> & { includeLayout?: boolean },
): RecordScreen<Documents> {
  const screen = assembleRecordScreen(prepareRecordScreen(file, nowIso, choices, options), undefined, options);
  if (options.includeLayout === true) {
    try {
      return { ...screen, ...healthLayout(screen, file, nowIso, options.idOf) };
    } catch {
      // The client can still draw the original screen.
    }
  }
  return screen;
}

export type AssembledScreen<Documents> = ReturnType<typeof assembleRecordScreen<Documents>>;
export type RecordScreen<Documents> = AssembledScreen<Documents> & {
  layout?: HealthLayout;
  myData: { whtr?: import('./record-rows').MyDataRow };
};
