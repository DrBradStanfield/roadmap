import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { appleHealthCards, type AppleHealthCard } from '@roadmap/health-core/apple-health-view';
import type { Vo2MaxBandsRow } from '@roadmap/health-core/vo2max-bands';
import { appleHealthSnapshot, readAppleHealth, subscribeAppleHealth } from '../storage/apple-health-reader';
import { chartTimestamp, formatShortDate } from '../lib/constants';
import { observeVisibility } from '../lib/observe-visibility';
import { trackProductEvent } from '../lib/server-api';
import { scrollToTop } from '../lib/reveal';
import { historyLazy } from './history-chunk';
import { ErrorBoundary } from './ErrorBoundary';
import { RowTrend } from './MyDataRows';
import type { FormSlots } from './MyHealth';

function watchTopic(el: Element) {
  const read = (visible: boolean) => {
    if (visible && el.isConnected && !el.closest('[hidden],.md-page-open')) void readAppleHealth();
  };
  if (typeof IntersectionObserver !== 'undefined') return observeVisibility(el, read, { rootMargin: '200px 0px' });
  const check = () => {
    const { top, bottom, height } = el.getBoundingClientRect();
    read(height > 0 && bottom >= -200 && top <= window.innerHeight + 200);
  };
  window.addEventListener('scroll', check, true);
  window.addEventListener('resize', check);
  check();
  return () => {
    window.removeEventListener('scroll', check, true);
    window.removeEventListener('resize', check);
  };
}

export function useAppleHealth(panel: RefObject<HTMLDivElement>, enabled: boolean, bands?: Vo2MaxBandsRow | null) {
  const snapshot = useSyncExternalStore(subscribeAppleHealth, appleHealthSnapshot);
  useEffect(() => {
    if (!enabled || snapshot?.phase !== 'idle' || !panel.current) return;
    const topics = panel.current.querySelectorAll('[data-topic="sleep"],[data-topic="fitness"]');
    const stops = Array.from(topics, watchTopic);
    return () => stops.forEach(stop => stop());
  });
  const days = enabled && snapshot?.phase === 'done' ? snapshot.days : undefined;
  return useMemo(() => days ? appleHealthCards(days, bands ?? null, new Date()) : [], [days, bands]);
}

function Source({ updated }: { updated: string }) {
  const when = new Date(updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return <span className="md-row-meta"><span>From Apple Health</span> · <time className="md-row-date" dateTime={updated}>Updated {when}</time></span>;
}

function Latest({ card, className, unitClass }: { card: AppleHealthCard; className: string; unitClass: string }) {
  if (card.key === 'sleep') return <span className={className}>{card.latest.text}</span>;
  return <>
    <span className={className}>{card.latest.text.slice(0, -card.unit.length - 1)}</span>{' '}
    <span className={unitClass}>{card.unit}</span>
  </>;
}

export function AppleCards({ cards, open }: { cards: AppleHealthCard[]; open: FormSlots['rows']['open'] }) {
  return cards.map(card => (
    <div className="section-card mh-rows-card no-print" key={card.key}>
      <button type="button" className="md-row" onClick={e => {
        open({ kind: 'appleHealth', key: card.key }, e.currentTarget);
        trackProductEvent('apple_health_history_opened');
      }}>
        <span className="md-row-name">
          <span className="md-row-label">{card.title}</span>
          <span className="md-row-meta">{formatShortDate(card.latest.day)}</span>
        </span>
        <RowTrend points={card.trend} tint={card.tint}/>
        <span className="md-row-reading">
          <Latest card={card} className="md-row-value" unitClass="md-row-unit"/>
          {card.band && <span className="md-row-meta">{card.band}</span>}
        </span>
      </button>
      <Source updated={card.updated}/>
    </div>
  ));
}

const chart = historyLazy('TimeSeriesChart');

export function AppleHistory({ card, close }: { card?: AppleHealthCard; close: () => void }) {
  const [Chart] = useState(chart);
  const title = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!card) { close(); return; }
    scrollToTop(page.current);
    title.current?.focus({ preventScroll: true });
  }, [card?.key]);
  if (!card) return null;
  return (
    <section className="md-page no-print" ref={page} aria-label={card.title} onKeyDown={e => {
      if (e.key === 'Escape' && !e.defaultPrevented) close();
    }}>
      <button type="button" className="md-back" onClick={close}>‹ Back</button>
      <h3 ref={title} tabIndex={-1} className="health-section-title md-page-title">{card.title}</h3>
      <p className="md-page-latest">
        <Latest card={card} className="md-page-latest-value" unitClass="md-page-latest-unit"/>
        {card.band && <span className="md-page-latest-day">{card.band}</span>}
        <span className="md-page-latest-day">{formatShortDate(card.latest.day)}</span>
      </p>
      <Source updated={card.updated}/>
      {card.rows.length > 1 && (
        <ErrorBoundary feature="value_page_chart" fallback={<p className="md-page-empty">The chart could not load.</p>}>
          <Suspense fallback={<p className="history-loading">Loading chart…</p>}>
            <Chart title={card.title} showTitle={false} unit={card.unit} color={card.tint}
              data={card.rows.map(r => ({ x: chartTimestamp(r.day), y: r.value, text: r.text }))}/>
          </Suspense>
        </ErrorBoundary>
      )}
      <h4 className="md-page-subtitle">History</h4>
      <ul className="md-history">
        {card.rows.map(row => <li className="md-history-row" key={row.day}>
          <span className="md-history-day">{formatShortDate(row.day)}</span>
          <span className="md-history-value">{row.text}</span>
        </li>)}
      </ul>
    </section>
  );
}
