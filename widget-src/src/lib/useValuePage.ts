import type { LibraryPageId } from '@roadmap/health-core/library/types';
import { useEffect, useReducer, useRef, type RefObject } from 'react';
import { DRAFTS_CLEARED_EVENT } from './storage';
import { useUnfinished } from './unfinished';
import { useLiveRegion } from '../components/MatrixSavedCells';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';
import type { Send } from '../components/RecordSheets';
import { ROWS, depth, hasSheet, type PageSubject, type ValueViewEvent, shown, transition, type CameFrom, type RevealCell } from './value-view-machine';

export type { RevealCell };

/** The history-state key a phone value page's entry carries (US-62 AC10). */
const VALUE_PAGE_STATE = 'hrValuePage';
const LEAVE_UNSAVED = 'Leave without saving the value you typed?';
/** Said when a chat edit closes a page that held typed input. */
const TYPED_NOT_SAVED = 'Your typed value was not saved.';

const markers = [undefined, true, 'b'];
const sheetMarkers = [undefined, 's1', 's2', 's3'];
const marker = () => window.history.state?.[VALUE_PAGE_STATE];
const entryDepth = () => Math.max(0, markers.indexOf(marker()), sheetMarkers.indexOf(marker()));
const restoreOnLeave = () => { window.history.scrollRestoration = 'auto'; };
function pushPageEntry(level: number, sheet: boolean) {
  const entries = sheet ? sheetMarkers : markers;
  window.history.scrollRestoration = 'manual';
  window.addEventListener('pagehide', restoreOnLeave); // the same listener is added once
  if (entryDepth() !== level) window.history.pushState({ ...window.history.state, [VALUE_PAGE_STATE]: entries[level] }, '');
}

/** The host page's saved scroll position for this entry is dropped when the widget restores its own (US-62 AC61). */
function dropHostScroll() {
  const state: unknown = window.history.state;
  if (!state || typeof state !== 'object' || !('scrollTop' in state)) return;
  const kept: Record<string, unknown> = { ...state };
  delete kept.scrollTop;
  window.history.replaceState(kept, '');
}

const droppedEntries = new WeakSet<PopStateEvent>();
export const isPageDrop = (event: PopStateEvent) => droppedEntries.has(event);

export function useValuePage(revealCell: RevealCell, panelRef: RefObject<HTMLDivElement | null>,
  sendSheet: Send, shownErase?: string) {
  const [view, send] = useReducer(transition, ROWS);
  // A chat reveal closes the value page; only a filled grid cell opens the table (adversary R6).
  const { revealing, reading, page: pageShown, table: tableShown } = shown(view, revealCell);
  const open = view.kind === 'rows' ? null : view;
  const level = depth(view);
  const pendingBack = useRef(false);
  const consume = (steps: number) => {
    if (!steps || pendingBack.current) return;
    pendingBack.current = true;
    window.addEventListener('popstate', event => {
      pendingBack.current = false;
      droppedEntries.add(event);
    }, { capture: true, once: true });
    window.history.go(-steps);
  };
  /** Written by the open page's form as it renders, while it holds typed, unsaved input. */
  const pageDirty = useRef(false);
  useUnfinished(() => pageDirty.current);
  const mayLeave = () => !pageDirty.current || window.confirm(LEAVE_UNSAVED);

  // `from` is the row pressed: WebKit does not focus a button on a tap, so the active element is stale.
  const origin = (el: Element | null): CameFrom => ({
    el, y: window.scrollY,
    fallback: el?.closest('.mh-topic')?.querySelector<HTMLElement>('h3,h4') ?? panelRef.current?.querySelector('.mh-title'),
  });
  const enter = (event: Extract<ValueViewEvent, { type: 'reading' | 'open' | 'sheet' }>) => {
    const next = transition(view, event);
    if (next === view) return;
    if (event.type === 'open') sendSheet({ kind: 'open' });
    send(event);
    if (!pendingBack.current) pushPageEntry(depth(next), hasSheet(next));
  };
  const dispatchSheet: Send = event => {
    if ('opener' in event) enter({ type: 'sheet', from: origin(event.opener), reveal: revealCell });
    if (event.kind === 'closed' && view.kind === 'sheet') {
      send({ type: 'close' });
      consume(entryDepth());
    }
    sendSheet(event);
  };
  const openReading = (id: LibraryPageId, el: HTMLElement) => enter({ type: 'reading', id, from: origin(el), reveal: revealCell });
  const openPage = (subject: PageSubject, from?: Element) =>
    enter({ type: 'open', subject, from: origin(from ?? document.activeElement), reveal: revealCell });
  /** From one page to another: asks first if the page holds typed input. */
  const switchPage = (subject: ValueSubject) => { if (mayLeave()) openPage(subject); };
  /** Restore the previous level after it becomes visible. */
  const finishClose = ({ el, y, fallback }: CameFrom) => {
    if (open?.kind === 'sheet') {
      sendSheet({ kind: 'closed' });
      send({ type: 'close' });
      return;
    }
    if (!reading) {
      pageDirty.current = false;
      sendSheet({ kind: 'close' });
    }
    send({ type: 'close' });
    requestAnimationFrame(() => {
      window.scrollTo?.({ top: y, behavior: 'instant' });
      dropHostScroll();
      const target = el instanceof HTMLElement && el.isConnected ? el : fallback;
      // Keep the saved offset unless a layout change moved the opener off screen.
      target?.scrollIntoView?.({ behavior: 'instant', block: 'nearest' });
      target?.focus({ preventScroll: true });
    });
  };
  /** Closed from outside (an erase, a chat reveal): what it held goes, with its entry. */
  const drop = () => {
    sendSheet({ kind: 'drop' });
    send({ type: 'drop' });
    pageDirty.current = false;
    consume(Math.min(level, entryDepth()));
  };
  // "‹ Back": goes back, so its popstate closes the page.
  const closePage = () => {
    if (open?.kind === 'page') {
      if (!mayLeave()) return;
      pageDirty.current = false;
    }
    if (open && entryDepth() === level) window.history.back();
    else if (open) finishClose(open.from);
  };
  const showTable = (show: boolean) => send({ type: 'table', open: show, reveal: revealCell });
  // A grid mounted hidden never scrolled to its newest column: do it on showing.
  // The vitals and blood-test grids scroll whole date columns, so no clipped sliver shows beside
  // their names (H79, US-62 AC11). Only where Trend scrolls with the data (a phone): a sticky
  // Trend (desktop) would cover New.
  useEffect(() => {
    if (!tableShown) return;
    panelRef.current?.querySelectorAll<HTMLElement>('.md-table .bt-timeline-scroll').forEach(el => {
      const trend = el.querySelector('.bt-header-row .bt-cell-trend');
      const snap = !el.closest('.alr-matrix') && trend && getComputedStyle(trend).position !== 'sticky';
      const colW = snap ? el.querySelector<HTMLElement>('.bt-header-row .bt-cell-value')?.offsetWidth ?? 0 : 0;
      el.scrollLeft = tableLanding(el.scrollWidth, el.clientWidth, colW);
    });
  }, [tableShown]);

  // A reload on a page's entry opens on the rows: drop the stale marker, so the next page pushes its own.
  useEffect(() => {
    if (!entryDepth()) return;
    if (sheetMarkers.indexOf(marker()) > 0) return consume(entryDepth());
    const host = { ...window.history.state };
    delete host[VALUE_PAGE_STATE];
    window.history.replaceState(host, '');
  }, []);
  // While a page is open it answers Back, and an erase, here or on another device,
  // closes it and drops what it held (US-16 AC2a).
  useEffect(() => {
    if (!open) return;
    const onPop = (event: PopStateEvent) => {
      if (isPageDrop(event)) {
        for (let i = 1; i <= level; i++) pushPageEntry(i, hasSheet(view));
        return;
      }
      // A page left open on My health while another tab shows does not answer Back.
      if (entryDepth() >= level || panelRef.current?.closest('[hidden]')) return;
      // Settings cover the page: Back closes them (HealthTool), and the page keeps its entry.
      if (panelRef.current?.querySelector('.mh-page-host[hidden]')) { pushPageEntry(level, hasSheet(view)); return; }
      // Back from a page holding typed input, declined: stay, and keep the entry.
      if (open.kind === 'page' && !mayLeave()) { pushPageEntry(level, hasSheet(view)); return; }
      finishClose(open.from);
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener(DRAFTS_CLEARED_EVENT, drop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener(DRAFTS_CLEARED_EVENT, drop);
    };
  }, [open]);
  const [sayPanel, panelMessages] = useLiveRegion('md-panel-messages');
  // A reveal drops every level. Switching tabs keeps the page and its released sheet (US-77 AC48).
  // Read as the reveal renders: the page unmounts in this commit, and its form clears the mark as it goes.
  const revealDropsTyping = revealing && !!open && pageDirty.current;
  useEffect(() => {
    if (!open || !revealing) return;
    if (revealDropsTyping) sayPanel(TYPED_NOT_SAVED);
    drop();
  }, [revealing]);

  const erase = useRef(shownErase);
  useEffect(() => {
    if (erase.current !== shownErase && hasSheet(view)) drop();
    erase.current = shownErase;
  }, [shownErase]);

  return { dispatchSheet, reading, openReading, pageShown, tableShown, openPage, switchPage, closePage, drop, showTable, pageDirty, panelMessages };
}

/** Where a table's grid opens (US-62 AC11): at its right edge, or, given its date column's width, at the last whole
 *  column before that edge, so the newest saved column shows whole beside the names, with New, and no sliver. */
export function tableLanding(scrollWidth: number, clientWidth: number, columnWidth: number): number {
  if (columnWidth <= 0) return scrollWidth;
  return Math.max(0, Math.floor((scrollWidth - clientWidth) / columnWidth) * columnWidth);
}
