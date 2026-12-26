import type { LibraryPageId } from '@roadmap/health-core/library/types';
import type { AppleHealthCard } from '@roadmap/health-core/apple-health-view';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';

export type PageSubject = ValueSubject | { kind: 'appleHealth'; key: AppleHealthCard['key'] };

/** The field a chat edit filled, for My health to show (US-16 AC2). */
export type RevealCell = { field: string; grid: boolean } | null;
/** What held the focus, and the scroll, as a page opened: Back returns there (US-62 AC29). */
export type CameFrom = { el: Element | null; y: number; fallback?: HTMLElement | null };

type SheetFrame = { kind: 'sheet'; from: CameFrom };
type Parent =
  | { kind: 'rows' }
  | SheetFrame
  | { kind: 'page'; parent?: SheetFrame; subject: PageSubject; from: CameFrom };

export type ValueView = { table: boolean; seen: RevealCell } & (
  | Parent
  | { kind: 'reading'; id: LibraryPageId; from: CameFrom; parent: Parent }
);

export type ValueViewEvent =
  | { type: 'sheet'; from: CameFrom; reveal: RevealCell }
  | { type: 'open'; subject: PageSubject; from: CameFrom; reveal: RevealCell }
  | { type: 'reading'; id: LibraryPageId; from: CameFrom; reveal: RevealCell }
  | { type: 'drop' }
  | { type: 'close' }
  | { type: 'table'; open: boolean; reveal: RevealCell };

export const ROWS: ValueView = { kind: 'rows', table: false, seen: null };

export function hasSheet(view: Parent | ValueView) {
  const base = view.kind === 'reading' ? view.parent : view;
  return base.kind === 'sheet' || (base.kind === 'page' && !!base.parent);
}

export function depth(view: Parent | ValueView): number {
  switch (view.kind) {
    case 'rows': return 0;
    case 'sheet': return 1;
    case 'page': return view.parent ? 2 : 1;
    case 'reading': return 1 + depth(view.parent);
  }
}

function rowsOf(view: ValueView): ValueView {
  return view.kind === 'rows' ? view : { kind: 'rows', table: view.table, seen: view.seen };
}

export function transition(view: ValueView, event: ValueViewEvent): ValueView {
  switch (event.type) {
    case 'sheet':
      return view.kind === 'rows' || view.kind === 'sheet'
        ? { kind: 'sheet', from: event.from, table: view.table, seen: event.reveal } : view;
    case 'reading':
      return view.kind === 'reading' ? view
        : { kind: 'reading', parent: view, from: event.from, id: event.id, table: view.table, seen: event.reveal };
    case 'open':
      if (view.kind === 'reading') return view;
      return { kind: 'page', parent: view.kind === 'sheet' ? view : view.kind === 'page' ? view.parent : undefined,
        subject: event.subject, from: event.from, table: view.table, seen: event.reveal };
    case 'close':
      if (view.kind === 'reading' || (view.kind === 'page' && view.parent)) return { ...view.parent, table: view.table, seen: view.seen };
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
