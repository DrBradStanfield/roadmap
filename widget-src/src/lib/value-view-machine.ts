// My health's view state (US-62 AC10, AC11, US-79 AC20)
//   rows ──openPage──▶ page(subject) ──switchPage──▶ page(other subject) (asks if typed)
//   rows ──link──▶ reading(rows) ──Back──▶ rows
//   page ──About──▶ reading(page) ──Back──▶ page (draft kept)
//   page ──close or Back──▶ rows (focus returns to the opener)
//   page / reading ──erase or chat reveal──▶ rows (drop all levels)
// Back ignores a hidden tab and closes Settings first. Reload clears the current marker.
// All views carry the table toggle and the last reveal seen. A new grid reveal shows the table.
import type { LibraryPageId } from '@roadmap/health-core/library/types';
import type { AppleHealthCard } from '@roadmap/health-core/apple-health-view';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';

export type PageSubject = ValueSubject | { kind: 'appleHealth'; key: AppleHealthCard['key'] };

/** The field a chat edit filled, for My health to show (US-16 AC2). */
export type RevealCell = { field: string; grid: boolean } | null;
/** What held the focus, and the scroll, as a page opened: Back returns there (US-62 AC29). */
export type CameFrom = { el: Element | null; y: number; fallback?: HTMLElement | null };

/** The return stack is bounded: a page returns to rows, a reading retains that whole frame. */
type Parent =
  | { kind: 'rows' }
  | { kind: 'page'; subject: PageSubject; from: CameFrom };

export type ValueView = { table: boolean; seen: RevealCell } & (
  | Parent
  | { kind: 'reading'; id: LibraryPageId; from: CameFrom; parent: Parent }
);

export type ValueViewEvent =
  | { type: 'open'; subject: PageSubject; from: CameFrom; reveal: RevealCell }
  | { type: 'reading'; id: LibraryPageId; from: CameFrom; reveal: RevealCell }
  | { type: 'drop' }
  | { type: 'close' }
  | { type: 'table'; open: boolean; reveal: RevealCell };

export const ROWS: ValueView = { kind: 'rows', table: false, seen: null };

export function depth(view: ValueView): 0 | 1 | 2 {
  return view.kind === 'rows' ? 0 : view.kind === 'reading' && view.parent.kind === 'page' ? 2 : 1;
}

function rowsOf(view: ValueView): ValueView {
  return view.kind === 'rows' ? view : { kind: 'rows', table: view.table, seen: view.seen };
}

export function transition(view: ValueView, event: ValueViewEvent): ValueView {
  switch (event.type) {
    case 'reading':
      return view.kind === 'reading' ? view
        : { kind: 'reading', parent: view, from: event.from, id: event.id, table: view.table, seen: event.reveal };
    case 'open':
      if (view.kind === 'reading') return view;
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
    revealing, base,
    reading: !revealing && view.kind === 'reading' ? view : null,
    page: base.kind === 'page' && !revealing ? base.subject : null,
    table: view.table || (revealing && revealCell.grid),
  };
}
