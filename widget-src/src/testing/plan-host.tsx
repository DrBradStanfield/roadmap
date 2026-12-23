import { useState, type ReactNode } from 'react';
import type { HealthResults } from '@roadmap/health-core/types';
import type { StatTile } from '@roadmap/health-core/stat-tiles';
import { planSections, topicSections } from '@roadmap/health-core/plan-sections';
import { OpenEvidenceContext, PlanCardList, QuickStats } from '../components/PlanCards';
import { usePlanView } from '../components/ResultsPanel';
import type { AlcoholQuestion } from '../components/AlcoholQuestion';

const NO_FORMS = { medications: [], screenings: [], screeningNote: null };

export function PlanHost({ readReport, results, isValid, tiles = [], showEmailCapture, formStage, syncControl, remindersSection, onDeleteData, isDeleting, alcoholQuestion, hasUnsavedLongitudinal, onSaveLongitudinal, shownErase = '' }: {
  readReport?: Parameters<typeof usePlanView>[0]['readReport'];
  results: HealthResults | null;
  isValid: boolean;
  tiles?: StatTile[];
  showEmailCapture?: boolean;
  formStage?: number;
  syncControl?: (ctx: { hasData: boolean; attention: boolean }) => ReactNode;
  remindersSection?: ReactNode;
  onDeleteData?: () => Promise<boolean>;
  isDeleting?: boolean;
  alcoholQuestion?: AlcoholQuestion;
  hasUnsavedLongitudinal?: boolean;
  onSaveLongitudinal?: () => Promise<unknown>;
  /** A new value means another device's erase was re-read. */
  shownErase?: string;
}) {
  const [erased, setErased] = useState(0);
  const sections = planSections(results?.suggestions ?? []);
  const layout = topicSections(sections, NO_FORMS);
  const plan = usePlanView({ readReport, layout, planned: isValid && !!results, knownMinor: !!results?.knownMinor, shownErase: `${shownErase}:${erased}`, showEmailCapture, formStage, alcoholQuestion, hasUnsavedLongitudinal, onSaveLongitudinal });
  const planned = isValid && !!results;
  return (
    <OpenEvidenceContext.Provider value={plan.evidence}>
      <div className="mh-page">
        {tiles.length > 0 && <QuickStats tiles={tiles}/>}
        {layout.sections.map(section => (
          <section key={section.topic} data-topic={section.topic}>
            <h3>{section.title}</h3>
            <PlanCardList cards={section.cards} ids={section.cards.map((_, i) => `mh-card-${section.topic}-${i}`)} plan={plan}/>
          </section>
        ))}
        {plan.pdf}
        {plan.foot}
        <div className="mh-settings">
          {planned && !results.knownMinor && remindersSection}
          {syncControl?.({ hasData: planned, attention: plan.attention })}
          {planned && onDeleteData && (
            <button className="delete-data-link" disabled={isDeleting}
                    onClick={async () => { if (await onDeleteData()) setErased(n => n + 1); }}>Delete all my data</button>
          )}
        </div>
        {plan.report}
      </div>
    </OpenEvidenceContext.Provider>
  );
}
