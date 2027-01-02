import { useEffect, useRef, useState } from 'react';
import { isLpaUnit } from '@roadmap/health-core/cell-unit';
import { localDay } from '@roadmap/health-core/merge';
import { DAY_NOT_HAPPENED } from '@roadmap/health-core/lab-series';
import { isCalendarDay } from '@roadmap/health-core/measurement-history';
import type { ProposedFieldEdit } from '@roadmap/health-core/chat-edits';
import type { LpaUnit, MetricType, UnitSystem } from '@roadmap/health-core/units';
import type { CellUnit } from './blood-test-cell';
import { chosenRecord, draftKeys, DRAFTS_CLEARED_EVENT, ownLogOffHasBegun, pageOnChosenRecord, safeGetItem, safeRemoveItem, safeSetItem } from './storage';
import type { SaveTask } from './matrix-save';
import { draftShownUnder } from './stamped-storage';
import { getShownErase } from './roadmap-data';

export type Offer = ProposedFieldEdit & { date: string };
type ChatSource = { edit: Offer; reply?: Offer[] };
export type MatrixPrefill = (metric: MetricType, value: number, fromUnit: UnitSystem, date: string | null,
  source?: ChatSource, check?: boolean) => string | null;

// Compare the stated values before display conversion or rounding. Keep dates named together distinct.
export function correctsDate(old: Offer, prior: Offer[], reply: Offer[]) {
  const pressure = (e: Offer) => e.field === 'systolicBp' || e.field === 'diastolicBp';
  const sameCell = (e: Offer) => e.field === old.field || (pressure(old) && pressure(e));
  if (reply.some(e => sameCell(e) && e.date === old.date)) return false;
  const cell = prior.filter(e => sameCell(e) && e.date === old.date);
  return reply.some(e => e.field === old.field && cell.every(half => reply.some(f =>
    f.date === e.date && f.field === half.field && f.displayValue === half.displayValue && f.unitSystem === half.unitSystem)));
}

type Typed<K extends string> = Partial<Record<K, string>>;
type Expected = SaveTask['expected'];

/** Per-page-load token so restamp only reinterprets cells typed by hand in this load. */
const PAGE = Math.random().toString(36).slice(2);

// Original chat units and values belong to this page only. JSON omits symbol keys.
const CHAT = Symbol();

// The cell reads as another key holds it, so this page does not store it. JSON omits symbol keys.
const KEPT = Symbol();

// Keep the rows shown when typing began until the cell empties or its day changes.
// Further typing clears the refusal without accepting a different row.
interface CellMeta { unit?: CellUnit; expected?: Expected; byHand?: string; at?: number; [CHAT]?: Offer[]; [KEPT]?: true; refused?: string }

export interface MatrixDraft<K extends string> {
  /** Stored only when explicitly picked; omitted means today on every load. */
  draft: { date?: string; values: Typed<K> };
  backfills: Record<string, Typed<K>>;
  meta: Record<string, CellMeta>;
}

/** column is null for the draft column, or the saved column's day. */
export type CellRef<K extends string> = [column: string | null, key: K];

const EMPTY = { draft: { values: {} }, backfills: {}, meta: {} };
const holdsAny = (cells: object) => Object.values(cells).some(Boolean);
const holdsText = (state: MatrixDraft<string>) => holdsAny(state.draft.values) || holdsAny(state.backfills);
const isObject = (v: unknown): v is object => !!v && typeof v === 'object';
const keptDay = (day: unknown) => (typeof day === 'string' && isCalendarDay(day) ? day : undefined);
const dayOf = (state: MatrixDraft<string>) => state.draft.date ?? localDay(new Date());
const notYet = (day: string) => day > localDay(new Date());
const savable = <K extends string>(day: string, values: Typed<K>): Typed<K> => (notYet(day) ? {} : values);
const refusalOf = (column: string | null, day: string, typed: unknown, meta: CellMeta | undefined) =>
  (column === null && typed && notYet(day) ? DAY_NOT_HAPPENED : meta?.refused ?? null);

// Device storage is untrusted. An invalid saved day falls back to today.
function loadDraft<K extends string>(storageKey: string): MatrixDraft<K> | null {
  try {
    // Ignore drafts from another record or a different erase.
    const kept = draftShownUnder(safeGetItem(storageKey), getShownErase(), chosenRecord());
    if (!isObject(kept)) return null;
    const { draft, backfills, meta } = kept as Partial<MatrixDraft<K>>;
    return {
      draft: { date: keptDay(draft?.date), values: isObject(draft?.values) ? draft.values : {} },
      backfills: isObject(backfills) ? backfills : {},
      meta: isObject(meta) ? meta : {},
    };
  } catch {
    return null;
  }
}

function storeDraft<K extends string>(storageKey: string, record: string, value: MatrixDraft<K>): boolean {
  if (holdsText(value)) return safeSetItem(storageKey, JSON.stringify({ erase: getShownErase(), record, value }));
  safeRemoveItem(storageKey);
  return true;
}

interface Cell<K extends string> { id: string; column: string | null; typed: Typed<K>; meta: CellMeta }
type IdOf<K extends string> = (cell: CellRef<K>) => string;
type Kept = { key: string; id: string; mark: string };

const typedAt = ({ meta }: { meta: CellMeta }) => Number(meta.at) || 0; // none from a page that kept no time
const markOf = <K extends string>(cell: Cell<K>) => JSON.stringify([typedAt(cell), cell.typed]);

function cellsIn<K extends string>({ draft, backfills, meta }: MatrixDraft<K>, idOf: IdOf<K>): Cell<K>[] {
  const cells = new Map<string, Cell<K>>();
  for (const [column, values] of [[null, draft.values] as const, ...Object.entries(backfills)]) {
    for (const [key, text] of Object.entries(isObject(values) ? values : {}) as Array<[K, string]>) {
      if (!text) continue;
      const id = idOf([column, key]);
      const cell = cells.get(id) ?? { id, column, typed: {}, meta: isObject(meta[id]) ? meta[id] : {} };
      Object.assign(cell.typed, { [key]: text });
      cells.set(id, cell);
    }
  }
  return [...cells.values()];
}

function draftOf<K extends string>(date: string | undefined, cells: Cell<K>[]): MatrixDraft<K> {
  const draft: MatrixDraft<K> = { draft: { date, values: {} }, backfills: Object.create(null), meta: {} };
  for (const { id, column, typed, meta } of cells) {
    Object.assign(column === null ? draft.draft.values : (draft.backfills[column] ??= {}), typed);
    draft.meta[id] = meta;
  }
  return draft;
}

// Offer the newest text of each cell. Older text for it goes only when that cell is changed, saved or emptied here.
// The New column has one day, so text typed under another day stays under its own key for a later visit.
function openDrafts<K extends string>(grid: string, idOf: IdOf<K>): { state: MatrixDraft<K>; kept: Kept[] } {
  const found = draftKeys(grid).flatMap((key) => {
    const draft = loadDraft<K>(key);
    return draft ? cellsIn(draft, idOf).map(cell => ({ ...cell, key, date: draft.draft.date, day: dayOf(draft) })) : [];
  }).sort((a, b) => typedAt(b) - typedAt(a));
  const newest = found.find(c => c.column === null) ?? found[0];
  const offered = found.filter(c => c.column !== null || c.day === newest.day);
  return {
    state: draftOf(newest?.date, offered.filter((c, i) => offered.findIndex(o => o.id === c.id) === i).map(c => ({ ...c, meta: { ...c.meta, [KEPT]: true } }))),
    kept: offered.map(c => ({ key: c.key, id: c.id, mark: markOf(c) })),
  };
}

// Text typed since this page read the key has another mark and stays.
function release<K extends string>({ key, id, mark }: Kept, record: string, idOf: IdOf<K>): void {
  const draft = loadDraft<K>(key);
  if (draft) storeDraft(key, record, draftOf(draft.draft.date, cellsIn(draft, idOf).filter(c => c.id !== id || markOf(c) !== mark)));
}

function withCell<K extends string>(
  state: MatrixDraft<K>, [column, key]: CellRef<K>, typed: string, id: string, sameCell: (k: K) => boolean,
  meta: (was: CellMeta | undefined) => CellMeta,
): MatrixDraft<K> {
  const cells: Typed<K> = { ...(column === null ? state.draft.values : state.backfills[column]) };
  if (typed) cells[key] = typed;
  else delete cells[key];
  const metas = { ...state.meta };
  if ((Object.keys(cells) as K[]).some(sameCell)) metas[id] = meta(metas[id]);
  else delete metas[id];
  if (column === null) return { ...state, draft: { ...state.draft, values: cells }, meta: metas };
  const backfills = { ...state.backfills };
  if (holdsAny(cells)) backfills[column] = cells;
  else delete backfills[column];
  return { ...state, backfills, meta: metas };
}

export function useMatrixDraft<K extends string>(storageKey: string, record: {
  // True only for an empty slot in a saved column. If filled elsewhere, keep the draft without committing it.
  onScreen: (column: string, key: K) => boolean;
  /** Rows currently shown under the cell's slots on that day (null means empty). */
  rowsUnder: (day: string, key: K) => Expected;
  /** Groups keys sharing one cell (e.g. blood pressure halves) under one expectation. */
  cellOf?: (key: K) => string;
  // For unstamped drafts, use this device's unit at page start, before the record's units apply.
  // This is a guess. Another tab may have changed it.
  legacyUnit?: (key: K) => CellUnit | undefined;
}) {
  const { onScreen, rowsUnder, cellOf = (key: K) => key, legacyUnit } = record;
  const idOf = ([column, key]: CellRef<K>) => `${column ?? 'new'}|${cellOf(key)}`;
  const [opened] = useState(() => {
    // Restore only on the chosen record so another record's draft is never loaded.
    if (!pageOnChosenRecord()) return { state: EMPTY, kept: [] };
    const { state, kept } = openDrafts(storageKey, idOf);
    for (const { id, typed, meta } of cellsIn(state, idOf)) {
      const unit = legacyUnit?.(Object.keys(typed)[0] as K);
      if (unit && !meta.unit) state.meta[id] = { ...meta, unit, [KEPT]: undefined };
    }
    return { state, kept };
  });
  const kept = useRef<Kept[]>(opened.kept);
  const ownKey = useRef(`${storageKey}:${Math.random().toString(36).slice(2)}`).current;
  const [state, setState] = useState<MatrixDraft<K>>(opened.state);
  const date = dayOf(state);
  const { values } = state.draft;
  const metaOf = (cell: CellRef<K>): CellMeta | undefined => state.meta[idOf(cell)];
  const taken = (key: K) => {
    const expected = metaOf([null, key])?.expected;
    return !!values[key] && Object.entries(rowsUnder(date, key)).some(([metric, id]) => id !== (expected?.[metric] ?? null));
  };

  const erase = getShownErase();
  const submittedRecord = chosenRecord();
  useEffect(() => {
    // Clear every page's draft if this page began log-off. Otherwise, off the chosen record, leave storage alone.
    if (ownLogOffHasBegun()) { draftKeys(storageKey).forEach(safeRemoveItem); return; }
    const record = chosenRecord(); // read before the check: after a log-off it would name the next person's record
    if (!pageOnChosenRecord() || erase !== getShownErase()) return;
    const stored = storeDraft(ownKey, record, draftOf(state.draft.date, cellsIn(state, idOf).filter(c => !c.meta[KEPT])));
    kept.current = kept.current.filter((k) => {
      const meta = state.meta[k.id];
      if (meta && (meta[KEPT] || !stored)) return true;
      release(k, record, idOf);
      return false;
    });
  }, [storageKey, state]);

  // Drop in-memory draft on erase so the next keystroke or blur cannot write old values into the new record.
  useEffect(() => {
    const drop = () => setState(EMPTY);
    window.addEventListener(DRAFTS_CLEARED_EVENT, drop);
    return () => window.removeEventListener(DRAFTS_CLEARED_EVENT, drop);
  }, []);

  const set = (s: MatrixDraft<K>, cell: CellRef<K>, typed: string, meta: (was: CellMeta | undefined) => CellMeta) =>
    withCell(s, cell, typed, idOf(cell), (k) => cellOf(k) === cellOf(cell[1]), meta);

  let proposed = state;
  return {
    prefill: (key: K, typed: string, unit: CellUnit | undefined, offered: string | null,
      source?: ChatSource, check = false) => {
      const today = localDay(new Date());
      const day = offered ?? today;
      if (!isCalendarDay(day)) return null;
      let next = proposed;
      if (source?.reply) {
        for (const column of [null, ...Object.keys(next.backfills)]) {
          const cells = column === null ? next.draft.values : next.backfills[column];
          for (const k of Object.keys(cells) as K[]) {
            const chat = next.meta[idOf([column, k])]?.[CHAT];
            if (chat?.length && correctsDate(chat[0], chat, source.reply)) {
              next = set(next, [column, k], '', was => was ?? {});
            }
          }
        }
      }
      const contains = (cells?: Typed<K>) => (Object.keys(cells ?? {}) as K[]).some(k => cellOf(k) === cellOf(key));
      const sameDay = dayOf(next) === day;
      const occupied = !sameDay && holdsAny(next.draft.values);
      const saved = onScreen(day, key) && (occupied || contains(next.backfills[day]) || day !== today);
      const column = saved && !(sameDay && contains(next.draft.values)) ? day : null;
      const current = column === null ? next.draft.values : next.backfills[column];
      const meta = next.meta[idOf([column, key])];
      const liveEntry = column === null && day === today && (!source || source.reply);
      const blocked = (column === null && occupied) || (!liveEntry && contains(current) && !meta?.[CHAT]);
      if (!check) {
        if (!blocked) {
          if (column === null) next = { ...next, draft: { ...next.draft, date: day } };
          next = set(next, [column, key], typed, was => ({
            unit, expected: was?.expected ?? rowsUnder(day, key), at: Date.now(),
            [CHAT]: source ? [...(was?.[CHAT] ?? []).filter(f => f.field !== source.edit.field), source.edit] : [],
          }));
        }
        proposed = next;
        setState(next);
      }
      return blocked ? null : column ?? 'draft';
    },
    draft: { date, values },
    // Never save the New column past the device's current day.
    savable: savable(date, values),
    backfills: state.backfills,
    // Includes invalid, restored and displaced text.
    holdsText: holdsText(state),
    type: (cell: CellRef<K>, typed: string, unit?: CellUnit) => setState((s) => set(s, cell, typed, (was) => ({
      unit, expected: was?.expected ?? rowsUnder(cell[0] ?? dayOf(s), cell[1]), byHand: PAGE, at: Date.now(),
    }))),
    // iOS Reset sends an empty string. Keep the current day.
    setDate: (day: string) => {
      if (!isCalendarDay(day)) return;
      setState((s) => {
        const meta = { ...s.meta };
        if (day !== dayOf(s)) {
          for (const key of Object.keys(s.draft.values) as K[]) meta[idOf([null, key])] = { ...meta[idOf([null, key])], [CHAT]: undefined, [KEPT]: undefined, at: Date.now(), expected: rowsUnder(day, key) };
        }
        return { ...s, draft: { ...s.draft, date: day }, meta };
      });
    },
    unitOf: (cell: CellRef<K>): UnitSystem | undefined => {
      const unit = metaOf(cell)?.unit;
      return unit === 'si' || unit === 'conventional' ? unit : undefined;
    },
    // No Lp(a) stamp means the original unit is unknown.
    lpaUnitOf: (cell: CellRef<K>): LpaUnit | undefined => {
      const unit = metaOf(cell)?.unit;
      return isLpaUnit(unit) ? unit : undefined;
    },
    // A remount keeps the mark. Drafts from a previous page load keep their original units.
    restamp: (key: K, from: CellUnit, to: CellUnit) => setState((s) => {
      const meta = { ...s.meta };
      for (const column of [null, ...Object.keys(s.backfills)]) {
        const id = idOf([column, key]);
        if (meta[id]?.unit === from && meta[id]?.byHand === PAGE) meta[id] = { ...meta[id], unit: to, [KEPT]: undefined };
      }
      return { ...s, meta };
    }),
    // Missing expectations mean empty slots.
    expected: (cell: CellRef<K>): Expected => metaOf(cell)?.expected ?? {},
    clashes: (key: K) => !!values[key] && !!state.backfills[date]?.[key] && onScreen(date, key),
    taken,
    // This render holds the submitted text. Text typed in New since then stays, a pressure as one pair.
    settle: (answers: Array<[string | null, K[], string | undefined]>) => setState((s) => {
      if (submittedRecord !== chosenRecord() || erase !== getShownErase()) return s;
      let next = s;
      for (const [column, keys, refused] of answers) {
        const id = idOf([column, keys[0]]);
        if (column === null && keys.some(k => s.draft.values[k] !== values[k])) continue;
        if (refused) next = { ...next, meta: { ...next.meta, [id]: { ...next.meta[id], refused, [KEPT]: undefined } } };
        else for (const key of keys) next = set(next, [column, key], '', was => was ?? {});
      }
      return holdsAny(next.draft.values) ? next : { ...next, draft: { values: next.draft.values } };
    }),
    refusal: (cell: CellRef<K>) => refusalOf(cell[0], date, values[cell[1]], metaOf(cell)),
  };
}

