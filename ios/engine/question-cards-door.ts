// US-77 AC32, US-79 AC6, AC7: the question cards My health offers and where each sits, decided once in health-core
// (placeQuestionCards) from the record's own plan layout and birth data. An optional door: outside the hashed contract.
import { knownMinorOf } from '../../packages/health-core/src/calc-basic';
import { placeQuestionCards } from '../../packages/health-core/src/library/question-cards';
import { derivePlanInputs } from '../../packages/health-core/src/plan-inputs';
import { planSections, topicSections } from '../../packages/health-core/src/plan-sections';
import { computeRecordPlan } from '../../packages/health-core/src/record-plan';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { formsOf } from './my-data-forms';

/** The record's question cards {cards, topics}. Its topic cards are screenJson's own: the record plan's sections placed
 *  by topicSections against My health's questions; none without a plan (no usable height). A known minor is told by
 *  the birth data alone, so it holds with no plan too. */
export function questionCardsOf(file: RoadmapFile, nowIso: string) {
  const now = new Date(nowIso);
  const derived = derivePlanInputs(file, now);
  const plan = computeRecordPlan(file, now, {}, derived);
  const layout = plan ? topicSections(planSections(plan.suggestions), formsOf(file, nowIso, derived)) : null;
  const cardsOf = (topic: string) => layout?.sections.find(section => section.topic === topic)?.cards ?? [];
  return placeQuestionCards(cardsOf, knownMinorOf(derived.inputs, now));
}
