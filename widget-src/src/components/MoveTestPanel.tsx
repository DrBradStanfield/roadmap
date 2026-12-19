// US-04 AC5: move a saved blood test to the day it was really drawn. A saved
// column's date header picks the day; picking writes nothing (iOS fires the
// date input's change while its wheel spins). It opens this panel, which
// names every value that moves and asks about each clash. The page owns one
// move for both matrices (InputPanel); only the Move button writes.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { METRIC_TO_FIELD } from '@roadmap/health-core/mappings';
import { canMove, coreOf, moveAnswers, moveTestView, MOVE_CHANGED, refusalText, shortDay } from '@roadmap/health-core/move-test-view';
import type { MetricType, UnitSystem } from '@roadmap/health-core/units';
import type { MoveKeep, MovePlan, MoveRejection } from '@roadmap/health-core/record-edits';
import { MOVE_UNASKED, transition, type MoveTestEvent, type MoveTestState } from '@roadmap/health-core/move-test-flow';
import type { CellUnit } from '../lib/blood-test-cell';
import { lpaRowsToCheck, useLpaKept, useLpaUnit } from '../lib/lpa-unit';
import type { MoveOutcome } from '../storage/roadmap-store';
import { getShownErase } from '../lib/roadmap-data';
import { SAVE_ERRORS, useLiveRegion } from './MatrixSavedCells';

export { MOVE_CHANGED };

/** The record's side of a move: HealthTool's, which re-reads the record after one. */
export interface MoveTestApi {
  preview: (from: string, to: string) => MovePlan | MoveRejection | null;
  move: (from: string, to: string, expectedIds: string[], keep: MoveKeep, erase: string) => Promise<MoveOutcome>;
}

/** What a matrix's saved headers take from the page's one move. A matrix
 *  calls `onHeld(day, true)` when a day starts holding typed text or an open
 *  editor and `onHeld(day, false)` when it stops, once per hold. */
export interface MoveHeaders {
  onPick: (from: string, to: string) => void;
  picked: { from: string; to: string } | null;
  held: ReadonlySet<string>;
  onHeld: (day: string, held: boolean) => void;
}

export const MOVE_TYPED = 'Save or clear the values you typed in this column first.';
export const MOVE_LPA = "First answer the question about this test's Lp(a) result, just above.";

/** Typed text or an open editor on the day the test moves to (US-04 AC5b). */
const moveTypedOn = (day: string) => `Save or clear the values you typed on ${shortDay(day)} first.`;

/** Why the press writes nothing, or null: a column the move reads holds typed
 *  text or an open editor, the test's own day (AC5) or the new day (AC5b), where
 *  the moved row would fill the slot a typed value waits in. */
function typedHold(from: string, to: string, isHeld: (day: string) => boolean): string | null {
  if (isHeld(from)) return MOVE_TYPED;
  return isHeld(to) ? moveTypedOn(to) : null;
}

/**
 * The page's one move: the headers both matrices take, and the panel with the
 * line that says how the move went. Holds are counted here, and `held` changes
 * only when a day starts or stops holding, so a memoised lab group does not
 * re-render as each editor opens and closes. Without `api` the headers stay plain.
 */
export function useMoveTest({ api, unitSystem, unitOverrides, bloodTestHistory, labValues }: {
  api?: MoveTestApi; unitSystem: UnitSystem; unitOverrides?: Record<string, UnitSystem>;
  /** The record the page holds: the panel's plan is read again when it changes. */
  bloodTestHistory: unknown; labValues: unknown;
}): { headers?: MoveHeaders; panel: ReactNode } {
  const [move, send] = useReducer(transition, MOVE_UNASKED);
  const shown = move.phase === 'open' || move.phase === 'saving' ? move : null;
  const [pickedFrom, pickedTo] = shown ? [shown.from, shown.to] : [];
  const picked = useMemo(() => (pickedFrom === undefined || pickedTo === undefined ? null : { from: pickedFrom, to: pickedTo }), [pickedFrom, pickedTo]);
  const counts = useRef(new Map<string, number>());
  const [held, setHeld] = useState<ReadonlySet<string>>(() => new Set());
  const [say, status] = useLiveRegion('bt-move-status');

  const onPick = useCallback((from: string, to: string) => send({ type: 'pick', from, to }), []);
  const onHeld = useCallback((day: string, holds: boolean) => {
    counts.current.set(day, (counts.current.get(day) ?? 0) + (holds ? 1 : -1));
    setHeld(prev => {
      const now = (counts.current.get(day) ?? 0) > 0;
      if (now === prev.has(day)) return prev;
      const next = new Set(prev);
      if (now) next.add(day); else next.delete(day);
      return next;
    });
  }, []);
  const headers = useMemo(() => (api ? { onPick, picked, held, onHeld } : undefined), [api, onPick, picked, held, onHeld]);
  const panel = <>
    {shown && api && (
      <MoveTestPanel key={`${shown.from}>${shown.to}`} move={shown} send={send} api={api}
        unitSystem={unitSystem} unitOverrides={unitOverrides} bloodTestHistory={bloodTestHistory} labValues={labValues}
        isHeld={day => (counts.current.get(day) ?? 0) > 0} say={say}/>
    )}
    {/* The status line shows from the first pick on, so the page carries no empty line before then. */}
    {move.phase !== 'unasked' && status}
  </>;
  return { headers, panel };
}

function MoveTestPanel({ move, send, api, unitSystem, unitOverrides, bloodTestHistory, labValues, isHeld, say }: {
  move: Extract<MoveTestState, { phase: 'open' | 'saving' }>; send: Dispatch<MoveTestEvent>;
  api: MoveTestApi; unitSystem: UnitSystem; unitOverrides?: Record<string, UnitSystem>;
  bloodTestHistory: unknown; labValues: unknown;
  isHeld: (day: string) => boolean; say: (message: string) => void;
}) {
  const { from, to, answers } = move;
  const saving = move.phase === 'saving';
  const failure = move.phase === 'open' ? move.failure : null;
  const error = failure && (failure.status === 'invalid' ? refusalText(failure.refusal) : SAVE_ERRORS.error);
  const onClose = () => send({ type: 'close' });
  const [lpaUnit] = useLpaUnit(unitSystem);
  useLpaKept(); // the check's "keep as saved" answer frees Move
  const plan = useMemo(() => api.preview(from, to), [api, from, to, bloodTestHistory, labValues]);
  // On a phone the panel opens below the whole table, out of sight of the header just tapped.
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); }, [from, to]);
  if (!plan) return null;
  const refused = !('rows' in plan);

  const unitOf = (metric: MetricType): CellUnit => (metric === 'lpa' ? lpaUnit : unitOverrides?.[METRIC_TO_FIELD[metric]] ?? unitSystem);
  const view = refused ? null : moveTestView(plan, { from, unitOf });
  const body = view && <>
    <p>{view.question}</p>
    <ul className="bt-move-rows">
      {view.rows.map(row => <li key={row.id}>{row.text}</li>)}
    </ul>
    {view.report && <p className="lpa-check-note">{view.report}</p>}
    {view.clashes.map(({ heldId, heading, held, moving }) => (
      <fieldset key={heldId} className="bt-move-clash">
        <legend>{heading}</legend>
        <label><input type="radio" name={`move-${heldId}`} checked={answers[heldId] === 'held'}
          onChange={() => send({ type: 'answer', heldId, keep: 'held' })}/>{` ${held}`}</label>
        <label><input type="radio" name={`move-${heldId}`} checked={answers[heldId] === 'moving'}
          onChange={() => send({ type: 'answer', heldId, keep: 'moving' })}/>{` ${moving}`}</label>
      </fieldset>
    ))}
  </>;

  // The Lp(a) check reads a row's createdAt, which the moved row would lose (adversary R1).
  // A moved Lp(a) row is a core lab row; the check reads it as the measurement it was (US-66 AC9).
  const lpaWaits = !refused && lpaRowsToCheck(plan.rows.filter(r => coreOf(r) === 'lpa').map(r => ({ ...r, metricType: 'lpa' })), unitSystem).length > 0;
  const answered = !refused && canMove(plan, answers, lpaWaits);

  const press = async () => {
    if (refused || !view) return;
    // Typed since the picker opened, or on the new day: nothing is written (Codex R2).
    const typed = typedHold(from, plan.to, isHeld);
    if (typed) { onClose(); say(typed); return; }
    send({ type: 'press' });
    const keep = moveAnswers(plan, answers);
    // A throw is a failed save, never a panel stuck saving (US-04 AC5c). The erase is the one shown at the press.
    const outcome = await api.move(from, plan.to, plan.rows.map(r => r.id), keep, getShownErase()).catch(() => ({ status: 'error' as const }));
    if (outcome.status === 'ok') say(view.success);
    else if (outcome.status === 'changed') say(MOVE_CHANGED);
    send({ type: 'landed', opened: move.opened, outcome });
  };

  return (
    <div ref={panelRef} className="screening-notice bt-move-panel">
      {refused ? <p>{refusalText(plan)}</p> : body}
      {lpaWaits && <p className="lpa-check-note">{MOVE_LPA}</p>}
      {error && <p className="alr-add-notice" role="alert">{error}</p>}
      <div className="alr-add-actions">
        {!refused && <button type="button" className="alr-add-save" disabled={saving || !answered} onClick={() => void press()}>Move</button>}
        <button type="button" className="alr-add-cancel" disabled={saving} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
