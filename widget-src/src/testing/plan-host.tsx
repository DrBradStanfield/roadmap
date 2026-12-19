// Test support: the plan's parts as My health draws them (US-62 phase 5),
// without the rest of the page, for the suites that test the plan alone: the
// real usePlanView, its cards by topic, the tiles, the foot, and Settings' plan
// parts (reminders, the record, Delete all my data) as HealthTool passes them.
// Imported by tests only.
import { useState, type ReactNode } from 'react';
import type { HealthResults } from '@roadmap/health-core/types';
import type { StatTile } from '@roadmap/health-core/stat-tiles';
import { getMarketCountry } from '../lib/market-country';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { usProductSections } from '@roadmap/health-core/us-products';
import { planSections, topicSections } from '@roadmap/health-core/plan-sections';
import { OpenEvidenceContext, PlanCardList, QuickStats } from '../components/PlanCards';
import { usePlanView } from '../components/ResultsPanel';
import type { AlcoholQuestion } from '../components/AlcoholQuestion';

const NO_FORMS = { medications: [], screenings: [], screeningNote: null };

export function PlanHost({ readReport, results, isValid, tiles = [], showEmailCapture, formStage, syncControl, remindersSection, onDeleteData, isDeleting, alcoholQuestion, hasUnsavedLongitudinal, onSaveLongitudinal, shownErase = '', cardsShown = true }: {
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
  /** The erase the screen shows: a new one is another device's erase, re-read. */
  shownErase?: string;
  /** The cards are on screen (HealthTool: the whole form is open). */
  cardsShown?: boolean;
}) {
  // A successful Delete here moves the erase, as useErase does.
  const [erased, setErased] = useState(0);
  const plain = planSections(results?.suggestions ?? []);
  const sections = (SHOPIFY_SURFACE && results && usProductSections(plain, results, getMarketCountry() === 'US', 'web')) || plain;
  const layout = topicSections(sections, NO_FORMS);
  const plan = usePlanView({ readReport, layout, planned: isValid && !!results, knownMinor: !!results?.knownMinor, shownErase: `${shownErase}:${erased}`, showEmailCapture, formStage, cardsShown, alcoholQuestion, hasUnsavedLongitudinal, onSaveLongitudinal });
  const planned = isValid && !!results;
  return (
    <OpenEvidenceContext.Provider value={plan.evidence}>
      <div className="mh-page">
        {tiles.length > 0 && <QuickStats tiles={tiles}/>}
        {layout.sections.map(section => (
          <section key={section.topic} data-topic={section.topic} ref={section.topic === 'supplements' ? plan.supplementsRef : undefined}>
            <h3>{section.title}</h3>
            <PlanCardList cards={section.cards} ids={section.cards.map((_, i) => `mh-card-${section.topic}-${i}`)} plan={plan}/>
            {section.ownershipLine && <p className="us-ownership no-print">{section.ownershipLine}</p>}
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
