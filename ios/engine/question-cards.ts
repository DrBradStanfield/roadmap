// US-77 AC32, US-79 AC6, AC7: the screen answer's question cards (plan.questions), decided once in health-core
// (placeQuestionCards) from the layout screenJson already built and the record's birth data.
import { knownMinorOf } from '../../packages/health-core/src/calc-basic';
import { placeQuestionCards } from '../../packages/health-core/src/library/question-cards';
import { derivePlanInputs, type PlanInputs } from '../../packages/health-core/src/plan-inputs';
import type { TopicLayout } from '../../packages/health-core/src/plan-sections';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

/** The question cards and where each sits: `layout` is the screen's plan.topics, none when the plan or its layout
 *  could not be made, and then no card sits among plan cards. A known minor is told by the birth data alone, so it
 *  holds with no plan too. Undefined only when even the birth data cannot be read; the app then shows no question row. */
export function questionsOf(file: RoadmapFile, nowIso: string, layout: TopicLayout | undefined, derived: PlanInputs | undefined) {
  try {
    const now = new Date(nowIso);
    const minor = knownMinorOf((derived ?? derivePlanInputs(file, now)).inputs, now);
    return placeQuestionCards((topic) => layout?.sections.find((section) => section.topic === topic)?.cards ?? [], minor);
  } catch {
    return undefined;
  }
}
