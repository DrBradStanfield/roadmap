import { Chevron } from './icons';
import { plainSuggestion } from '@roadmap/health-core/plan-sections';
import { CardFigureRoute } from './library/LibraryRoute';
import React, { createContext, useContext, useState, useId } from 'react';
import type { Suggestion } from '@roadmap/health-core/types';
import type { SuggestionEvidence } from '@roadmap/health-core/evidence';
import { statTileText, type StatTile } from '@roadmap/health-core/stat-tiles';
import type { TopicCard } from '@roadmap/health-core/plan-sections';
import { evidenceHeading } from '@roadmap/health-core/plan-card-words';
import { trackProductEvent } from '../lib/server-api';
import { alcoholDismiss, type AlcoholQuestion } from './AlcoholQuestion';
import type { PlanView } from './ResultsPanel';

/** Open reasons keyed by suggestion or tile. */
export interface OpenEvidence { opened: ReadonlySet<string>; toggle: (key: string) => void }
export const OpenEvidenceContext = createContext<OpenEvidence | null>(null);
export function useOpenEvidence(key: string): [boolean, () => void] {
  const shared = useContext(OpenEvidenceContext);
  const [own, setOwn] = useState(false);
  return shared ? [shared.opened.has(key), () => shared.toggle(key)] : [own, () => setOwn(o => !o)];
}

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
  // The summary is the button. Keep links outside it.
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

export function CardEvidence({ suggestion: { reason, guidelines = [], references = [] }, heading }: { suggestion: Suggestion; heading?: string }) {
  return <>
    {guidelines.length > 0 && <div className="suggestion-evidence-row">
      {guidelines.map(g => <span key={g} className="guideline-tag"><span>{g}</span></span>)}
    </div>}
    {(reason || references.length > 0) && <div className="evidence-content">
      {heading && <p className="evidence-label">{heading}</p>}
      {reason && <p className="evidence-reason">{reason}</p>}
      {references.length > 0 && <div className="evidence-refs">
        {references.map(ref => <a key={ref.url} href={ref.url} target="_blank" rel="noopener noreferrer">{ref.label}</a>)}
      </div>}
    </div>}
  </>;
}

/** `shown` forces the card open without a control or event.
 * Use `openKey` when one card shows in two places. */
export function SuggestionCard({ suggestion, alcoholQuestion, shown = false, line, lead, openKey, onToggle, level = 4, children }: {
  suggestion: Suggestion; alcoholQuestion?: AlcoholQuestion; shown?: boolean;
  line?: string | null; lead?: React.ReactNode; openKey?: string; onToggle?: (opening: boolean) => void;
  level?: 4 | 5 | 6; children?: React.ReactNode;
}) {
  const Heading = `h${level}` as const;
  const [opened, flip] = useOpenEvidence(openKey ?? suggestion.id);
  const open = shown || opened;
  // Send the event name alone on opening, never on close or render.
  const toggle = () => {
    if (!open) trackProductEvent('suggestion_opened');
    onToggle?.(!open);
    flip();
  };
  const dismiss = alcoholDismiss(suggestion, alcoholQuestion);
  const references = suggestion.references ?? [];
  return (
    <div className="suggestion-subsection">
      {/* The button holds only text, never a link. */}
      <Heading className={lead ? 'suggestion-title suggestion-title--lead' : 'suggestion-title'}>{lead}{shown ? <span className="suggestion-title-text">{suggestion.title}</span> : (
        <button type="button" className="suggestion-head" aria-expanded={open} onClick={toggle}>
          {line && !open ? <span className="suggestion-head-text">
            <span className="suggestion-title-text">{suggestion.title}</span>{' '}
            <span className="suggestion-line">{line}</span>
          </span> : <span className="suggestion-title-text">{suggestion.title}</span>}
          {references.length > 0 && <span className="suggestion-sources">Sources</span>}
          <Chevron/>
        </button>
      )}</Heading>
      {open && <div className="suggestion-open">
        {suggestion.description && <p className="suggestion-desc">{suggestion.description}</p>}
        {suggestion.figure && <CardFigureRoute card={suggestion.figure}/>}
        {suggestion.link && <a className="suggestion-link" href={suggestion.link} target="_blank" rel="noopener noreferrer">View product</a>}
        {suggestion.ingredients && suggestion.ingredients.length > 0 && (
          <ul className="suggestion-ingredients">
            {suggestion.ingredients.map(ing => <li key={ing}>{ing}</li>)}
          </ul>
        )}
        <CardEvidence suggestion={suggestion} heading={evidenceHeading(suggestion.reason)}/>
        {dismiss}
        {children}
      </div>}
    </div>
  );
}

export function cardIdAt(ids: readonly string[], i: number): string {
  if (ids[i] !== undefined) return ids[i];
  if (import.meta.env.DEV) throw new Error(`PlanCardList: no DOM id for card ${i} of ${ids.length}`);
  return `mh-card-at-${i}`;
}

/** Supply one DOM id per card, in the same order. */
export function PlanCardList({ cards, ids, plan, shown, question }: {
  cards: ReadonlyArray<TopicCard>; ids: readonly string[]; plan: PlanView; shown?: boolean;
  question?: (id: string) => React.ReactNode;
}) {
  const runs: { card: TopicCard; id: string }[][] = [];
  cards.forEach((card, i) => {
    const run = runs.at(-1);
    const entry = { card, id: cardIdAt(ids, i) };
    if (run && run[0].card.category === card.category && run[0].card.priority === card.priority) run.push(entry);
    else runs.push([entry]);
  });
  return <>{runs.map(run => <div key={run[0].id} className="suggestion-card suggestion-card--calm">
    {run.map(({ card, id }) => <div key={id} id={id} className="mh-card">
      {card.suggestions.map(s => <SuggestionCard key={s.id} suggestion={s} alcoholQuestion={plan.alcoholQuestion} shown={shown || plainSuggestion(s)}>{question?.(s.id)}</SuggestionCard>)}
    </div>)}
  </div>)}</>;
}

export function QuickStats({ tiles }: { tiles: StatTile[] }) {
  return (
    <section className="quick-stats">
      <div className="stats-grid">
        {tiles.map((tile) => <PlanTile key={tile.key} tile={tile}/>)}
      </div>
    </section>
  );
}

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
