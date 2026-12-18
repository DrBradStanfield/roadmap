/**
 * My health's view (US-62 AC10, AC11; US-16 AC2) as one named state: the rows,
 * a value page or Guides, then a reading over either. The table is a toggle that both carry, so a page
 * opened and closed over the table leaves it shown. `seen` is the last chat
 * reveal the user moved on from (a page opened, the table toggled); a newer
 * one closes the page and, for a grid cell, shows the table (adversary R6).
 *
 * Changed only through the pure `transition`. The hook (useValuePage) runs
 * what the browser must do: the history entry, the focus, the confirm.
 */
import type { LibraryPageId } from '@roadmap/health-core/library/types';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';

/** The field a chat edit filled, for My health to show (US-16 AC2). */
export type RevealCell = { field: string; grid: boolean } | null;
/** What held the focus, and the scroll, as a page opened: Back returns there (US-62 AC29). */
export type CameFrom = { el: Element | null; y: number; fallback?: HTMLElement | null };

/** The return stack is bounded: a page or Guides returns to rows, a reading retains that whole frame. */
type Parent =
  | { kind: 'guides'; from: CameFrom }
  | { kind: 'page'; subject: ValueSubject; from: CameFrom };

export type ValueView = { table: boolean; seen: RevealCell } & (
  | { kind: 'rows' }
  | Parent
  | { kind: 'reading'; id: LibraryPageId; from: CameFrom; parent: Parent }
);

export type ValueViewEvent =
  | { type: 'open'; subject: ValueSubject; from: CameFrom; reveal: RevealCell }
  | { type: 'guides'; from: CameFrom; reveal: RevealCell }
  | { type: 'reading'; id: LibraryPageId; from: CameFrom }
  | { type: 'drop' }
  | { type: 'close' }
  | { type: 'table'; open: boolean; reveal: RevealCell };

export const ROWS: ValueView = { kind: 'rows', table: false, seen: null };

function rowsOf(view: ValueView): ValueView {
  return view.kind === 'rows' ? view : { kind: 'rows', table: view.table, seen: view.seen };
}

export function transition(view: ValueView, event: ValueViewEvent): ValueView {
  switch (event.type) {
    case 'guides':
      return view.kind === 'rows' ? { ...view, kind: 'guides', from: event.from, seen: event.reveal } : view;
    case 'reading':
      return view.kind === 'page' || view.kind === 'guides'
        ? { kind: 'reading', parent: view, from: event.from, id: event.id, table: view.table, seen: view.seen } : view;
    case 'open':
      if (view.kind === 'reading' || view.kind === 'guides') return view;
      return { kind: 'page', subject: event.subject, from: event.from, table: view.table, seen: event.reveal };
    case 'close':
      if (view.kind === 'reading') return { ...view.parent, table: view.table, seen: view.seen };
      return rowsOf(view);
    case 'drop':
      return rowsOf(view);
    case 'table':
      return view.table === event.open && view.seen === event.reveal ? view : { ...view, table: event.open, seen: event.reveal };
  }
}

/** What shows, given the chat's latest reveal: one it has not moved on from hides the page. */
export function shown(view: ValueView, revealCell: RevealCell) {
  const base = view.kind === 'reading' ? view.parent : view;
  const revealing = !!revealCell && revealCell !== view.seen;
  return {
    revealing,
    page: base.kind === 'page' && !revealing ? base.subject : null,
    table: view.table || (revealing && revealCell.grid),
  };
}
