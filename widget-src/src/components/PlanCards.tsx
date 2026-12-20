import { aboutPage } from '@roadmap/health-core/library/links';
import { ReadingLink } from './library/ReadingLink';
import React, { createContext, useContext, useState, useId } from 'react';
import type { Suggestion } from '@roadmap/health-core/types';
import type { SuggestionEvidence } from '@roadmap/health-core/evidence';
import { statTileText, type StatTile } from '@roadmap/health-core/stat-tiles';
import type { TopicCard } from '@roadmap/health-core/plan-sections';
import type { UsProductBlock, UsSuggestion } from '@roadmap/health-core/us-products';
import { WHY_THIS_SUGGESTION } from '@roadmap/health-core/plan-card-words';
import { trackProductEvent } from '../lib/server-api';
import { alcoholDismiss, type AlcoholQuestion } from './AlcoholQuestion';
import type { PlanView } from './ResultsPanel';

/** Which reasons are open, by suggestion or tile on screen (US-62 AC28). */
export interface OpenEvidence { opened: ReadonlySet<string>; toggle: (key: string) => void }
export const OpenEvidenceContext = createContext<OpenEvidence | null>(null);
/** One reason's open state: the plan's shared one, or, outside a plan, its own. */
function useOpenEvidence(key: string): [boolean, () => void] {
  const shared = useContext(OpenEvidenceContext);
  const [own, setOwn] = useState(false);
  return shared ? [shared.opened.has(key), () => shared.toggle(key)] : [own, () => setOwn(o => !o)];
}

/** A control that opens a card's evidence by mouse or keyboard (US-07 AC16):
 *  focusable, says whether it is open, and Enter or Space toggles it. It holds
 *  only text, never a link (US-07 AC16a). Without `toggle`, nothing. */
function evidenceToggle(open: boolean, toggle: (() => void) | undefined, labelledBy?: string) {
  if (!toggle) return {};
  return {
    role: 'button', tabIndex: 0, 'aria-expanded': open, 'aria-labelledby': labelledBy, onClick: toggle,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); // Space would scroll the page
      toggle();
    },
  };
}

function StatCard({ openKey, label, value, status, evidence }: {
  openKey: string;
  label: string;
  value: React.ReactNode;
  status?: string;
  evidence?: SuggestionEvidence;
}) {
  const [open, toggle] = useOpenEvidence(openKey);
  const hasDetail = !!evidence;
  const id = useId();
  // The summary is the button, named by the title, value and status, so the open
  // tile's links sit outside it (US-07 AC16a). A click anywhere on the tile toggles.
  const { onClick, ...control } = evidenceToggle(open, hasDetail ? toggle : undefined, status ? `${id}l ${id}v ${id}s` : `${id}l ${id}v`);
  return (
    <div className={`stat-card${hasDetail ? ' stat-card-clickable' : ''}${open ? ' stat-card-open' : ''}`} onClick={onClick}>
      <span className="stat-summary" {...control}>
        <span className="stat-label" id={`${id}l`}>{label}</span>
        <span className="stat-value" id={`${id}v`}>{value}</span>
        {status && <span className="stat-status" id={`${id}s`}>{status}</span>}
      </span>
      {hasDetail && open && (
        <div className="stat-detail">
          <p className="stat-detail-text">{evidence.reason}</p>
          {evidence.guidelines.length > 0 && (
            <div className="stat-detail-guidelines">
              {evidence.guidelines.map(g => <span key={g} className="guideline-tag"><span>{g}</span></span>)}
            </div>
          )}
          {evidence.references.length > 0 && (
            <div className="evidence-refs">
              {evidence.references.map(ref => (
                <a key={ref.url} href={ref.url} target="_blank" rel="noopener noreferrer">{ref.label}</a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function suggestionHasEvidence(suggestion: Suggestion): boolean {
  return !!(suggestion.reason || (suggestion.references && suggestion.references.length > 0));
}

function SuggestionEvidence({ suggestion, open, onToggle }: { suggestion: Suggestion; open: boolean; onToggle: () => void }) {
  const hasEvidence = suggestionHasEvidence(suggestion);
  const label = useId();
  const hasGuidelines = suggestion.guidelines && suggestion.guidelines.length > 0;

  if (!hasGuidelines && !hasEvidence) return null;

  return (
    <div className="suggestion-evidence-section">
      <div className={`suggestion-evidence-row${hasEvidence ? ' evidence-toggle' : ''}`}
        {...evidenceToggle(open, hasEvidence ? onToggle : undefined, label)}>
        {hasGuidelines && suggestion.guidelines!.map(g => (
          <span key={g} className="guideline-tag"><span>{g}</span></span>
        ))}
        {hasEvidence && (
          <span id={label} className="evidence-label">{open ? '▾' : '▸'} {WHY_THIS_SUGGESTION}</span>
        )}
      </div>
      {open && hasEvidence && (
        <div className="evidence-content">
          {suggestion.reason && <p className="evidence-reason">{suggestion.reason}</p>}
          {suggestion.references && suggestion.references.length > 0 && (
            <div className="evidence-refs">
              {suggestion.references.map(ref => (
                <a key={ref.url} href={ref.url} target="_blank" rel="noopener noreferrer">
                  {ref.label}
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** US-61 AC4: Brad's product on a US adult's supplement card, at the card's foot. Never printed. */
function UsProductBlockView({ block }: { block: UsProductBlock }) {
  return (
    <div className="us-product no-print">
      <p className="us-product-line">{block.line}</p>
      <a
        className="us-product-link"
        href={block.url}
        target="_blank"
        rel="noopener"
        onClick={() => trackProductEvent('us_product_link_clicked', { product: block.product })}
      >
        {block.name}<span aria-hidden="true"> ↗</span>
      </a>
    </div>
  );
}

export function SuggestionCard({ suggestion, alcoholQuestion, usBlock, grouped }: {
  suggestion: Suggestion; alcoholQuestion?: AlcoholQuestion; usBlock?: UsProductBlock; grouped?: boolean;
}) {
  const [evidenceOpen, toggleOpen] = useOpenEvidence(suggestion.id);
  const dismiss = alcoholDismiss(suggestion, alcoholQuestion);
  const hasEvidence = suggestionHasEvidence(suggestion);
  const isSupplementCard = suggestion.category === 'supplements';
  const isSkinCard = suggestion.category === 'skin';
  const toggleEvidence = hasEvidence ? toggleOpen : undefined;
  const base = grouped ? 'suggestion-subsection' : 'suggestion-card';
  return (
    <div className={`${base} suggestion-card--calm${isSupplementCard ? ' supplement-card' : ''}${isSkinCard ? ' skin-card' : ''}${hasEvidence ? ' ' + base + '-clickable' : ''}`}>
      {dismiss && <div className={grouped ? 'suggestion-subsection-actions' : 'suggestion-header'}>{dismiss}</div>}
      <div className="suggestion-body" onClick={toggleEvidence}>
        <h4 className="suggestion-title">
          {suggestion.link ? (
            <a href={suggestion.link} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>
              {suggestion.title}
            </a>
          ) : (
            suggestion.title
          )}
        </h4>
        <p className="suggestion-desc">{suggestion.description}</p>
        {suggestion.ingredients && suggestion.ingredients.length > 0 && (
          <ul className="suggestion-ingredients">
            {suggestion.ingredients.map(ing => (
              <li key={ing}>{ing}</li>
            ))}
          </ul>
        )}
      </div>
      {hasEvidence && <SuggestionEvidence suggestion={suggestion} open={evidenceOpen} onToggle={toggleEvidence!} />}
      {usBlock && <UsProductBlockView block={usBlock} />}
    </div>
  );
}

/** The DOM id of a list's card `i` (US-09 AC7d). One missing is a bug: development throws; production falls back to its place in the list. */
export function cardIdAt(ids: readonly string[], i: number): string {
  if (ids[i] !== undefined) return ids[i];
  if (import.meta.env.DEV) throw new Error(`PlanCardList: no DOM id for card ${i} of ${ids.length}`);
  return `mh-card-at-${i}`;
}

/** One topic's cards, each with its DOM id (`ids`, in the same order); a grouped card as one card (US-62 AC18). */
export function PlanCardList({ cards, ids, plan }: { cards: ReadonlyArray<TopicCard<UsSuggestion>>; ids: readonly string[]; plan: PlanView }) {
  return <>{cards.map((card, i) => {
    const id = cardIdAt(ids, i);
    const grouped = card.suggestions.length > 1;
    const contents = card.suggestions.map(s => <SuggestionCard key={s.id} suggestion={s} grouped={grouped}
      alcoholQuestion={plan.alcoholQuestion} usBlock={s.usProduct}/>);
    return <div key={id} id={id} className="mh-card">
      {grouped ? <div className="suggestion-card grouped-card suggestion-card--calm"><div className="grouped-subsections">{contents}</div></div> : contents}
      {card.suggestions.some(s => s.id === 'measure-waist') && <ReadingLink link={aboutPage('waist')}/>}
    </div>;
  })}</>;
}

/** The plan's tiles (US-25 AC22), under the onboarding while it runs (US-62 AC25). */
export function QuickStats({ tiles }: { tiles: StatTile[] }) {
  return (
    <section className="quick-stats">
      <div className="stats-grid">
        {tiles.map((tile) => <PlanTile key={tile.key} tile={tile}/>)}
      </div>
    </section>
  );
}

/** One tile, its evidence a press away: in the tiles, and on its row's page (US-62 AC26). */
export function PlanTile({ tile }: { tile: StatTile }) {
  return (
    <StatCard
      openKey={`tile:${tile.key}`}
      label={tile.label}
      value={statTileText(tile)}
      status={tile.key === 'ibw' ? tile.status?.label : undefined}
      evidence={tile.evidence ?? (tile.about ? { reason: tile.about, guidelines: [], references: [] } : undefined)}
    />
  );
}
