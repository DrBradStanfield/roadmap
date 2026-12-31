import { useId, useLayoutEffect } from 'react';
import { evidenceHeading, PRIORITY_WORDS } from '@roadmap/health-core/plan-card-words';
import type { Suggestion } from '@roadmap/health-core/types';
import { trackProductEvent } from '../lib/server-api';
import { Chevron } from './icons';
import { CardEvidence, useOpenEvidence } from './PlanCards';

// The storefront queues commands until its async script replaces window.clarity.
// Discard a pending start and keep later assignments from installing a recorder.
// A late tag can prepend a start to .q before replacing the function.
const stopped = Object.defineProperty(() => {}, 'q', { get: () => [], set: () => {} });
// Clarity restarts itself on Back, after an idle spell and on a new address, with the last config it was given, and it
// takes a config only on a start. So its last one uploads nothing, loads nothing and writes no cookie. Without
// `includeSubdomains` it ignores its own consent cookie, which would turn `track` back on.
const NO_UPLOAD = { upload: () => {}, report: null, modules: [], track: false, includeSubdomains: false };
function stopRecording() {
  const page = window as Window & { clarity?: (command: string, config?: object) => void };
  if (page.clarity === stopped) return;
  try {
    page.clarity?.('stop');
    page.clarity?.('start', NO_UPLOAD);
    page.clarity?.('stop');
  } catch { /* A broken recorder must not hide the cards. */ }
  try {
    Object.defineProperty(page, 'clarity', { configurable: true, get: () => stopped, set: stopped });
  } catch { /* A host may have locked the global. */ }
}

/** The screen's `alerts`, above every topic (US-73 AC31). The iPhone's twin is SafetyCard.swift.
 *  Clarity records classes, ids and attributes even on masked text, so none here says what the cards are. */
export function SafetyCards({ cards }: { cards: readonly Suggestion[] | undefined }) {
  useLayoutEffect(() => { if (cards?.length) stopRecording(); }, [cards]);
  if (!cards?.length) return null;
  return <div className="mh-lead">{cards.map(card => <SafetyCard key={card.id} card={card}/>)}</div>;
}

function SafetyCard({ card }: { card: Suggestion }) {
  const [open, toggle] = useOpenEvidence(`alert:${card.id}`);
  const id = useId();
  return (
    <section className={`suggestion-card suggestion-card--calm${card.priority === 'attention' ? ' mh-lead-second' : ''}`} aria-labelledby={id}>
      <p className="mh-lead-mark">
        <svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true">
          <path fillRule="evenodd" clipRule="evenodd" d="M8.6 2.8a1.6 1.6 0 0 1 2.8 0l7 12.4a1.6 1.6 0 0 1-1.4 2.4H3a1.6 1.6 0 0 1-1.4-2.4l7-12.4ZM9.1 7v5h1.8V7H9.1Zm0 6.4v1.8h1.8v-1.8H9.1Z"/>
        </svg>
        {PRIORITY_WORDS[card.priority]}
      </p>
      <h3 id={id} className="suggestion-title">{card.title}</h3>
      {card.readingDate && <p className="suggestion-desc">{card.readingDate}</p>}
      <p className="suggestion-desc">{card.description}</p>
      {/* The event carries its name alone: never which card. */}
      <button type="button" className="suggestion-head" aria-expanded={open} aria-describedby={id}
        onClick={() => { if (!open) trackProductEvent('suggestion_opened'); toggle(); }}>
        <span className="suggestion-title-text">{evidenceHeading(card.reason)}</span>
        {!!card.references?.length && <span className="suggestion-sources">Sources</span>}
        <Chevron/>
      </button>
      {open && <div className="suggestion-open"><CardEvidence suggestion={card}/></div>}
    </section>
  );
}
