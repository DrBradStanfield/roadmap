import { aboutPage } from '@roadmap/health-core/library/links';
import { ReadingLink } from './library/ReadingLink';
import React, { createContext, useContext, useState, useId } from 'react';
import type { Suggestion } from '@roadmap/health-core/types';
import type { SuggestionEvidence } from '@roadmap/health-core/evidence';
import { statTileText, type StatTile } from '@roadmap/health-core/stat-tiles';
import type { TopicCard } from '@roadmap/health-core/plan-sections';
import type { UsProductBlock, UsSuggestion } from '@roadmap/health-core/us-products';
import { WHY_THIS_SUGGESTION } from '@roadmap/health-core/plan-card-words';
import { CAUTION_WORDS } from '@roadmap/health-core/card-cautions';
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

/** One suggestion, a row of its card, the same for every topic (owner's rulings 2026-12-21). Closed, it shows its title,
 *  a quiet "Sources" when it cites any, and the chevron; the title row opens it (US-73 AC18): the whole description,
 *  the details, then any block or control it carries (US-61's product, US-60's Dismiss). Each row opens on its own.
 *  `shown`: drawn open with no control and no event, as a screening sheet draws its suggestions (the iPhone's too). */
export function SuggestionCard({ suggestion, alcoholQuestion, usBlock, shown = false }: {
  suggestion: Suggestion; alcoholQuestion?: AlcoholQuestion; usBlock?: UsProductBlock; shown?: boolean;
}) {
  const [opened, flip] = useOpenEvidence(suggestion.id);
  const open = shown || opened;
  // US-73 AC18's usage signal on an opening, never a close or a render: the name alone, once per tab (trackProductEvent).
  // US-61 AC8: the product block counts as seen when its card opens, once per product per tab session.
  const toggle = () => {
    if (!open) {
      trackProductEvent('suggestion_opened');
      if (usBlock) trackProductEvent('us_product_shown', { product: usBlock.product });
    }
    flip();
  };
  const dismiss = alcoholDismiss(suggestion, alcoholQuestion);
  const references = suggestion.references ?? [];
  const guidelines = suggestion.guidelines ?? [];
  return (
    <div className="suggestion-subsection">
      {/* A disclosure: the heading holds the button, which holds only text, never a link (US-07 AC16a). */}
      <h4 className="suggestion-title">{shown ? <span className="suggestion-title-text">{suggestion.title}</span> : (
        <button type="button" className="suggestion-head" aria-expanded={open} onClick={toggle}>
          {/* A closed card whose text holds a safety line says so under its title, inside the button's name (US-73 AC25). */}
          {suggestion.caution && !open ? <span className="suggestion-head-text">
            <span className="suggestion-title-text">{suggestion.title}</span>{' '}
            <span className="suggestion-caution">{CAUTION_WORDS}</span>
          </span> : <span className="suggestion-title-text">{suggestion.title}</span>}
          {references.length > 0 && <span className="suggestion-sources">Sources</span>}
          <span className="suggestion-chevron" aria-hidden="true">{open ? '▴' : '▾'}</span>
        </button>
      )}</h4>
      {open && <div className="suggestion-open">
        <p className="suggestion-desc">{suggestion.description}</p>
        {suggestion.link && <a className="suggestion-link" href={suggestion.link} target="_blank" rel="noopener noreferrer">View product</a>}
        {suggestion.ingredients && suggestion.ingredients.length > 0 && (
          <ul className="suggestion-ingredients">
            {suggestion.ingredients.map(ing => <li key={ing}>{ing}</li>)}
          </ul>
        )}
        {guidelines.length > 0 && <div className="suggestion-evidence-row">
          {guidelines.map(g => <span key={g} className="guideline-tag"><span>{g}</span></span>)}
        </div>}
        {(suggestion.reason || references.length > 0) && <div className="evidence-content">
          <p className="evidence-label">{WHY_THIS_SUGGESTION}</p>
          {suggestion.reason && <p className="evidence-reason">{suggestion.reason}</p>}
          {references.length > 0 && <div className="evidence-refs">
            {references.map(ref => <a key={ref.url} href={ref.url} target="_blank" rel="noopener noreferrer">{ref.label}</a>)}
          </div>}
        </div>}
        {usBlock && <UsProductBlockView block={usBlock} />}
        {dismiss}
      </div>}
    </div>
  );
}

/** The DOM id of a list's card `i` (US-09 AC7d). One missing is a bug: development throws; production falls back to its place in the list. */
export function cardIdAt(ids: readonly string[], i: number): string {
  if (ids[i] !== undefined) return ids[i];
  if (import.meta.env.DEV) throw new Error(`PlanCardList: no DOM id for card ${i} of ${ids.length}`);
  return `mh-card-at-${i}`;
}

/** One topic's cards, each with its DOM id (`ids`, in the same order). Each run of one category and priority is one
 *  card, its suggestions as rows with a line between, in every topic (owner's ruling 2026-12-21; the iPhone's
 *  `PlanCard.grouped`). No card carries an icon: the topic's heading does. */
export function PlanCardList({ cards, ids, plan, shown }: {
  cards: ReadonlyArray<TopicCard<UsSuggestion>>; ids: readonly string[]; plan: PlanView; shown?: boolean;
}) {
  const runs: { card: TopicCard<UsSuggestion>; id: string }[][] = [];
  cards.forEach((card, i) => {
    const run = runs.at(-1);
    const entry = { card, id: cardIdAt(ids, i) };
    if (run && run[0].card.category === card.category && run[0].card.priority === card.priority) run.push(entry);
    else runs.push([entry]);
  });
  return <>{runs.map(run => <div key={run[0].id} className="suggestion-card suggestion-card--calm">
    {run.map(({ card, id }) => <div key={id} id={id} className="mh-card">
      {card.suggestions.map(s => <SuggestionCard key={s.id} suggestion={s} alcoholQuestion={plan.alcoholQuestion} usBlock={s.usProduct} shown={shown}/>)}
      {card.suggestions.some(s => s.id === 'measure-waist') && <ReadingLink link={aboutPage('waist')}/>}
    </div>)}
  </div>)}</>;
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
