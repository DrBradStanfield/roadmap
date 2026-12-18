// US-77 AC32, US-79 AC6, AC7: the question cards My health offers and where each sits, decided once in health-core
// (placeQuestionCards) from the record's own plan layout and birth data. An optional door: outside the hashed contract.
import { knownMinorOf } from '../../packages/health-core/src/calc-basic';
import { placeQuestionCards } from '../../packages/health-core/src/library/question-cards';
import { derivePlanInputs, type PlanInputs } from '../../packages/health-core/src/plan-inputs';
import { planSections, topicSections, type TopicLayout } from '../../packages/health-core/src/plan-sections';
import { computeRecordPlan } from '../../packages/health-core/src/record-plan';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { formsOf } from './my-data-forms';

/** The record's question cards {cards, topics}. Its topic cards are screenJson's own: the record plan's sections placed
 *  by topicSections against My health's questions; none without a plan (no usable height) or when laying it out fails,
 *  as the screen then draws without topics too. A known minor is told by the birth data alone, so it holds either way. */
export function questionCardsOf(file: RoadmapFile, nowIso: string) {
  const now = new Date(nowIso);
  const derived = derivePlanInputs(file, now);
  const layout = topicLayout(file, nowIso, derived);
  const cardsOf = (topic: string) => layout?.sections.find(section => section.topic === topic)?.cards ?? [];
  return placeQuestionCards(cardsOf, knownMinorOf(derived.inputs, now));
}

/** The record plan's cards by topic, or null with no plan or when the plan or its layout throws. */
function topicLayout(file: RoadmapFile, nowIso: string, derived: PlanInputs): TopicLayout | null {
  try {
    const plan = computeRecordPlan(file, new Date(nowIso), {}, derived);
    return plan ? topicSections(planSections(plan.suggestions), formsOf(file, nowIso, derived)) : null;
  } catch {
    return null;
  }
}
