import { Suspense, useId, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { IMPORT_REVIEW_TEXT } from '@roadmap/health-core/import-review';
import { appleHealthCards, type AppleHealthCard } from '@roadmap/health-core/apple-health-view';
import { bandStack } from '@roadmap/health-core/apple-health-display';
import type { Vo2MaxBandPosition } from '@roadmap/health-core/vo2max-band-place';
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
    const { top, bottom, width } = el.getBoundingClientRect();
    read(width > 0 && bottom >= -200 && top <= window.innerHeight + 200);
  };
  window.addEventListener('scroll', check, true);
  window.addEventListener('resize', check);
  check();
  return () => {
    window.removeEventListener('scroll', check, true);
    window.removeEventListener('resize', check);
  };
}

export function useAppleHealth(panel: RefObject<HTMLDivElement>, targets: string | null, bands?: Vo2MaxBandsRow | null) {
  const snapshot = useSyncExternalStore(subscribeAppleHealth, appleHealthSnapshot);
  useEffect(() => {
    if (!targets || (snapshot?.phase !== 'idle' && snapshot?.phase !== 'failed') || !panel.current) return;
    const topics = panel.current.querySelectorAll(targets);
    const stops = Array.from(topics, watchTopic);
    return () => stops.forEach(stop => stop());
  }, [panel, targets, snapshot]);
  const days = targets && snapshot?.phase === 'done' ? snapshot.days : undefined;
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

function BandStack({ position, tint }: { position: Vo2MaxBandPosition; tint: string }) {
  const { count, index, fraction } = position;
  const step = 30 / count;
  const height = step - 2;
  const bottom = 32;
  return (
    <svg className="md-row-trend" viewBox="0 0 56 36" aria-hidden="true" focusable="false">
      {Array.from({ length: count }, (_, i) => (
        <rect key={i} y={bottom - i * step - height} width="56" height={height} rx={height / 2}
          fill={i === index ? tint : 'gray'} fillOpacity={i === index ? bandStack.current : bandStack.rest}/>
      ))}
      <circle cx="28" cy={bottom - index * step - fraction * height} r="3.25" fill={tint} stroke="white" strokeWidth="1.5"/>
    </svg>
  );
}

export function AppleCards({ cards, open }: { cards: AppleHealthCard[]; open: FormSlots['rows']['open'] }) {
  if (!cards.length) return null;
  return (
    <div className={`section-card mh-rows-card no-print${cards.some(card => card.position) ? ' mh-banded' : ''}`}>
      {cards.map(card => (
        <button type="button" className="md-row" key={card.key} onClick={e => {
          open({ kind: 'appleHealth', key: card.key }, e.currentTarget);
          trackProductEvent('apple_health_history_opened');
        }}>
          <span className="md-row-name">
            <span className="md-row-label">{card.title}</span>
            <span className="md-row-meta">{formatShortDate(card.latest.day)}</span>
          </span>
          {card.position ? <>
            <BandStack position={card.position} tint={card.tint}/>
            <span className="md-row-reading">
              <span className="md-row-value">{card.position.label}</span>
              <span className="md-row-meta">{card.latest.text}</span>
            </span>
          </> : <>
            <RowTrend points={card.trend} tint={card.tint}/>
            <span className="md-row-reading">
              <Latest card={card} className="md-row-value" unitClass="md-row-unit"/>
            </span>
          </>}
        </button>
      ))}
      <Source updated={cards[0].updated}/>
    </div>
  );
}

const chart = historyLazy('TimeSeriesChart');

export function AppleHistory({ card, close }: { card: AppleHealthCard; close: () => void }) {
  const [all, setAll] = useState(false);
  const rowsId = useId();
  const sleep = card.key === 'sleep';
  const rows = all ? card.rows : card.rows.slice(0, 90);
  const points = useMemo(() => card.rows.slice(0, 365).map(r => ({
    x: chartTimestamp(r.day), y: sleep ? r.value / 60 : r.value, text: r.text,
  })), [card.rows, sleep]);
  const [Chart] = useState(chart);
  const title = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    scrollToTop(page.current);
    title.current?.focus({ preventScroll: true });
  }, [card.key]);
  return (
    <section className="md-page no-print" ref={page} aria-label={card.title} onKeyDown={e => {
      if (e.key === 'Escape' && !e.defaultPrevented) close();
    }}>
      <button type="button" className="md-back" onClick={close}>‹ Back</button>
      <h3 data-initial-focus ref={title} tabIndex={-1} className="health-section-title md-page-title">{card.title}</h3>
      <p className="md-page-latest">
        <Latest card={card} className="md-page-latest-value" unitClass="md-page-latest-unit"/>
        {card.position && <span className="md-page-latest-day">{card.position.label}</span>}
        <span className="md-page-latest-day">{formatShortDate(card.latest.day)}</span>
      </p>
      <Source updated={card.updated}/>
      {card.rows.length > 1 && (
        <ErrorBoundary feature="value_page_chart" fallback={<p className="md-page-empty">The chart could not load.</p>}>
          <Suspense fallback={<p className="history-loading">Loading chart…</p>}>
            <Chart title={card.title} showTitle={false} unit={sleep ? 'hours' : card.unit} color={card.tint}
              maxDecimals={sleep ? 2 : undefined} hidePoints={points.length > 40} data={points}/>
          </Suspense>
        </ErrorBoundary>
      )}
      <h4 className="md-page-subtitle">History</h4>
      <ul id={rowsId} className="md-history">
        {rows.map(row => <li className="md-history-row" key={row.day}>
          <span className="md-history-day">{formatShortDate(row.day)}</span>
          <span className="md-history-value">{row.text}</span>
        </li>)}
      </ul>
      {card.rows.length > 90 && (
        <button type="button" className="review-disclosure" aria-expanded={all} aria-controls={rowsId} onClick={() => setAll(!all)}>
          {all ? IMPORT_REVIEW_TEXT.hide : IMPORT_REVIEW_TEXT.showAll(card.rows.length)}
        </button>
      )}
    </section>
  );
}
