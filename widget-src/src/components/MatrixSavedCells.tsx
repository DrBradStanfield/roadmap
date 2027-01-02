import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { type Comparator } from '@roadmap/health-core/lab-limits';
import { numberText } from '@roadmap/health-core/typed-number';
import type { MetricType } from '@roadmap/health-core/units';
import { formatLabValue, savedLabText } from '@roadmap/health-core/lab-series';
import { headerDay, MOVE_TITLE } from '@roadmap/health-core/move-test-view';
import type { CorrectFn } from '../lib/matrix-save';
import { getShownErase } from '../lib/roadmap-data';
import { onPageHide } from '../lib/page-hide';
import { useUnfinished } from '../lib/unfinished';
import { describedBy } from '../lib/aria';
import { focusDropped } from '../lib/dropped-focus';
import { CLOSED, WAIT_MS, type ValueCellEvent, type ValueCellState, type Verdict, isOpen, messageOf, transition } from '../lib/value-cell-state';
import {
  type CellUnit,
  cellText,
  cellToSI,
  readTypedValue,
  readNumericCell,
  sameAsSaved,
  savedCellText,
  trendGeometry,
  validateTypedValue,
} from '../lib/blood-test-cell';
import { checkCellUnit } from './UnitCheck';
import { cellProblem, NumericInputCell } from './NumericInputCell';
import { DraftDateCell } from './DraftDateCell';
import type { MoveHeaders } from './MoveTestPanel';

export { headerDay };

// Only blood tests can move to another day.
export function BatchDateCell({ date, pinned, move }: { date: string; pinned: boolean; move?: MoveHeaders }) {
  if (move) {
    return <DraftDateCell date={date} picked={move.picked?.from === date ? move.picked.to : undefined} disabled={move.held.has(date)}
      onChange={day => { if (day) move.onPick(date, day); }}
      className={`bt-cell-value bt-cell-date bt-cell-movable${pinned ? ' bt-cell-pinned' : ''}`}
      title={MOVE_TITLE} ariaLabel={MOVE_TITLE}/>;
  }
  const [day, year] = headerDay(date);
  return (
    <div className={`bt-cell-value bt-cell-date${pinned ? ' bt-cell-pinned' : ''}`}>
      <div className="bt-date-day">{day}</div>
      <div className="bt-date-year">{year}</div>
    </div>
  );
}

interface ValueCellProps {
  cellId?: string;
  unitChecks?: RefObject<HTMLDivElement | null>;
  historyRow?: boolean;
  // Absent for a lab value, which is edited in its stored unit.
  metric?: MetricType;
  display?: CellUnit;
  // SI for a core metric, the stored unit for a lab value.
  value: number;
  // For a printed limit, `value` is the bound. The editor saves an exact value.
  comparator?: Comparator;
  // Shown when reports in a series used more than one unit.
  unit?: string;
  isOwnUnit?: (written: string) => boolean;
  rowId?: string;
  pinned: boolean;
  onActivate?: () => void;
  onDeactivate?: () => void;
  onCorrect?: CorrectFn;
  say?: (message: string) => () => void;
  ask?: (question: string) => () => void;
  // Spoken before the value, and as the editor's name. `name` is an attribute, so never a value or a lab
  // test's name: `labelledBy` points at that text on the page, and `unitId` at the row's unit.
  name?: string;
  labelledBy?: string;
  unitId?: string;
}

// Mount before the first message. Clear and set a task later so repeats are announced.
// A non-breaking space keeps storefront themes from hiding the empty region.
export function useLiveRegion(className: string, placeholder = '\u00a0'): [(message: string) => () => void, ReactElement] {
  const [said, setSaid] = useState('');
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const say = useCallback((message: string) => {
    window.clearTimeout(timer.current);
    setSaid('');
    const mine = timer.current = window.setTimeout(() => setSaid(message), 0);
    // Takes this message back, unless another was said since.
    return () => { if (timer.current === mine) { window.clearTimeout(mine); setSaid(''); } };
  }, []);
  // The Lp(a) check moves focus here when its notice goes.
  return [say, <p className={className} role="status" tabIndex={-1}>{said || placeholder}</p>];
}

export const SAVE_FAILED = 'Some values did not save. Try again.';

export { SAVE_ERRORS, saveErrorText } from '../lib/value-cell-state';

// A FHIR correction must never edit the saved row.
export function ValueCell({
  cellId, unitChecks, historyRow, metric, display, value, comparator, unit, isOwnUnit = () => false, rowId, pinned, onActivate, onDeactivate, onCorrect, say, ask = say, name, labelledBy, unitId,
}: ValueCellProps) {
  const generatedId = useId();
  const id = cellId ?? generatedId;
  const context = describedBy(labelledBy, name && id);
  const [state, setState] = useState<ValueCellState>(CLOSED);
  const machine = useRef(state);
  // A late save must compare the current unit with the unit the editor opened in.
  const shownIn = useRef(display);
  shownIn.current = display;
  const inputRef = useRef<HTMLInputElement>(null);
  const pointersDown = useRef(new Set<number>());
  const latest = useRef<{ leaveForUnit: () => void; verdict: (how: 'enter' | 'leave') => Verdict; onCorrect?: CorrectFn }>();

  // Wait until after the release so its click and any unit switch run first.
  // A release can be lost.
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const send = useCallback((event: ValueCellEvent) => {
    const { state: next, effects } = transition(machine.current, event);
    if (next !== machine.current) {
      machine.current = next;
      setState(next);
      window.clearTimeout(timer.current);
      if (next.kind === 'blurPending') timer.current = window.setTimeout(() => sendLeave(next.wait), WAIT_MS[next.wait]);
    }
    for (const { row, value: corrected, erase } of effects) {
      void latest.current?.onCorrect?.(row, corrected, erase).then(result =>
        send({ type: 'result', status: result, hadFocus: !!inputRef.current && focusDropped(inputRef.current) }));
    }
  }, []);
  const sendLeave = (due: 'delay' | 'press' | 'release' | 'hidden') => {
    const verdict = latest.current!.verdict('leave');
    send(due === 'delay' ? { type: 'delayDue', pressed: pointersDown.current.size > 0, verdict }
      : due === 'press' ? { type: 'pressCapDue', verdict }
      : due === 'release' ? { type: 'releaseDue', verdict }
      : { type: 'pageHidden', verdict });
  };

  const open = isOpen(state);
  // Call each callback once, even on unmount. The matrix counts open Lp(a) editors.
  useEffect(() => {
    if (!open) return;
    onActivate?.();
    const down = pointersDown.current;
    down.clear();
    const onDown = (e: PointerEvent) => {
      if (governs(e.target)) latest.current?.leaveForUnit();
      else down.add(e.pointerId);
    };
    const onUp = (e: PointerEvent) => {
      down.delete(e.pointerId);
      if (down.size === 0) send({ type: 'released' });
    };
    // A pending click-away save may never run in a hidden tab. Flush it on hide.
    // Never save text left in an open editor on hide.
    const leaveHidePath = onPageHide(() => sendLeave('hidden'));
    const listeners = [['pointerdown', onDown], ['pointerup', onUp], ['pointercancel', onUp]] as const;
    for (const [type, listener] of listeners) document.addEventListener(type, listener, true);
    return () => {
      for (const [type, listener] of listeners) document.removeEventListener(type, listener, true);
      leaveHidePath();
      onDeactivate?.();
    };
  }, [open]);
  const ownUnitControl = (target: EventTarget | null) => {
    const control = target instanceof Element ? target.closest('[data-unit-control]') : null;
    return !!control && !!inputRef.current?.closest('.bt-row')?.contains(control);
  };
  // The page's unit control changes every core metric but never a lab value.
  const governs = (target: EventTarget | null) => ownUnitControl(target)
    || (!!metric && target instanceof Element && !!target.closest('[data-unit-control="all"]'));

  const core = metric && display ? { metric, display } : null;
  const initialDisplay = core ? cellText(core.metric, value, core.display) : formatLabValue(value);
  const shownValue = core ? savedCellText(core.metric, value, core.display, comparator) : savedLabText(value, comparator);
  const canCorrect = !!(rowId && onCorrect);

  // Close unsaved on press, before the click can switch units.
  const edited = () => isOpen(machine.current) && machine.current.typed !== initialDisplay;
  const leaveForUnit = () => send({ type: 'leftForUnit', edited: edited() });
  useUnfinished(edited);
  // Never save typed text on a unit switch. Converting it back can round twice.
  // Use a layout effect so no keystroke or timer reads the text in the new unit first.
  useLayoutEffect(() => {
    if (isOpen(machine.current)) send({ type: 'unitSwitched', hadFocus: document.activeElement === inputRef.current });
  }, [display]);
  // Disabling the editor can drop focus. It stays mounted on refusal, so autoFocus won't run again.
  useEffect(() => {
    if (state.kind === 'editing' && state.refocus) { inputRef.current?.focus(); send({ type: 'refocused' }); }
  }, [state]);
  const message = messageOf(state);
  useEffect(() => {
    const takeBack = message ? say?.(message) : undefined;
    // A refusal goes with its cell's message. The others are said once and stay.
    return state.kind === 'closed' && state.refused ? takeBack : undefined;
  }, [message]);
  useEffect(() => send({ type: 'shownChanged' }), [value, display]);

  const readLab = (text: string) => readNumericCell(numberText(text, isOwnUnit));
  const unusable = (text: string) => text === initialDisplay ? false : core
    ? !!validateTypedValue(core.metric, text, core.display).error
    : readLab(text) === undefined;

  const verdict = (how: 'enter' | 'leave', confirmedText?: string): Verdict => {
    const now = machine.current;
    if (!isOpen(now)) return 'unchanged';
    const { typed } = now;
    if (how === 'leave' && unusable(typed)) return { refused: (typed.trim() && cellProblem({ ...core, isOwnUnit, value: typed })) || '' };
    if (shownIn.current !== now.unit) return 'unitChanged';
    // An emptied editor writes nothing.
    if (typed.trim() === '' || typed === initialDisplay) return 'unchanged';
    if (unusable(typed)) return 'unusable';
    const parsed = (core ? readTypedValue(core.metric, typed, core.display) : readLab(typed))!;
    const newValue = core ? cellToSI(core.metric, parsed, core.display) : parsed;
    if (sameAsSaved(parsed, initialDisplay, newValue, value)) return 'unchanged';
    if ((unitChecks !== undefined || historyRow) && core && typed !== confirmedText) {
      const check = checkCellUnit(core.metric, parsed, core.display);
      if (check) return { check };
    }
    return { save: newValue };
  };
  latest.current = { leaveForUnit, verdict, onCorrect };

  if (open) {
    const submit = () => send({ type: 'submitted', how: 'enter', verdict: verdict('enter') });
    const result = !!core && state.kind !== 'saving' && verdict('enter');
    const unitNotice = typeof result === 'object' && 'check' in result ? {
      target: unitChecks, name, check: result.check, say: ask,
      save: () => send({ type: 'submitted', how: 'enter', verdict: verdict('enter', state.typed) }),
      edit: () => inputRef.current?.focus(),
    } : undefined;
    const input = (
      <NumericInputCell
        unitNotice={unitNotice}
        metric={core?.metric}
        display={core?.display}
        isOwnUnit={isOwnUnit}
        value={state.typed}
        validationResult={state.typed === initialDisplay ? null : undefined}
        onChange={text => send({ type: 'typed', text })}
        externalError={message ?? null}
        wrapperClass={`bt-cell-input bt-cell-correcting${pinned ? ' bt-cell-pinned' : ''}`}
        active
        autoFocus
        disabled={state.kind === 'saving'}
        inputRef={inputRef}
        id={labelledBy && id}
        ariaLabel={name}
        ariaLabelledBy={labelledBy && context}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); submit(); }
          if (e.key === 'Escape') { e.preventDefault(); send({ type: 'escape' }); }
        }}
        onFocus={() => send({ type: 'focused' })}
        onBlur={historyRow ? undefined : e => ownUnitControl(e.relatedTarget) ? leaveForUnit() : send({ type: 'blurred' })}
      />
    );
    if (!historyRow) return input;
    const cancel = () => send({ type: 'escape' });
    return (
      <div className="md-correction" onFocus={() => send({ type: 'focused' })}
           onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) send({ type: 'blurred' }); }}
           onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); cancel(); } }}>
        {input}
        <div className="md-correction-actions" onPointerDown={e => {
          if (e.target instanceof HTMLButtonElement) e.target.focus();
        }}>
          <button type="button" disabled={state.kind === 'saving'} className="md-add-save" onClick={e => { if (unitNotice) e.currentTarget.focus(); submit(); }}>Save</button>
          <button type="button" disabled={state.kind === 'saving'} className="md-history-correct" onClick={cancel}>Cancel</button>
        </div>
      </div>
    );
  }

  const shown = (
    <>
      <span id={context && `${id}value`} className="bt-value-num num">
        {shownValue}
        {unit && <span className="alr-cell-unit">{unit}</span>}
      </span>
      {message && <span id={context && `${id}message`} className="bt-input-error-text">{message}</span>}
    </>
  );

  if (!canCorrect) {
    return <div className={`bt-cell-value${pinned ? ' bt-cell-pinned' : ''}`}>{shown}</div>;
  }

  return (
    <button
      type="button"
      id={context && id}
      aria-label={name}
      aria-labelledby={context && describedBy(context, `${id}value`, unitId, message && `${id}message`, historyRow && `${id}correct`)}
      ref={el => {
        if (el && state.kind === 'closed' && state.refocus) { el.focus(); send({ type: 'refocused' }); }
      }}
      className={`bt-cell-value bt-cell-clickable${pinned ? ' bt-cell-pinned' : ''}`}
      title="Click to correct this value"
      onClick={() => send({ type: 'opened', row: rowId!, unit: display, openAt: getShownErase(), text: initialDisplay })}
    >
      {shown}
      {historyRow && <span id={context && `${id}correct`} className="md-history-correct">Correct</span>}
    </button>
  );
}

// `limits[i]` marks a bound. Leave it out of the line.
export const Sparkline = memo(function Sparkline({ points, limits, width = 44, height = 18 }: { points: number[]; limits?: boolean[]; width?: number; height?: number }) {
  if (points.length < 2) {
    return (
      <svg width={width} height={height} style={{ display: 'block' }}>
        <line x1="0" y1={height / 2} x2={width} y2={height / 2}
              stroke="var(--bt-ink-200)" strokeDasharray="2 3" strokeWidth="1"/>
      </svg>
    );
  }
  const { coords, exact, line: d, area: areaD } = trendGeometry(points, limits, width, height, height - 2);
  return (
    <svg width={width} height={height} style={{ display: 'block' }}>
      {areaD && <path d={areaD} fill="var(--bt-ink-100)" opacity="0.7"/>}
      {areaD && <path d={d} fill="none" stroke="var(--bt-ink-700)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>}
      {exact.length === 1 && <circle cx={exact[0][0]} cy={exact[0][1]} r="1.75" fill="var(--bt-ink-700)"/>}
      {coords.map(([x, y], i) => limits?.[i] && (
        <circle key={i} className="bt-spark-limit" cx={x} cy={y} r="1.75" fill="none" stroke="var(--bt-ink-700)" strokeWidth="1"/>
      ))}
    </svg>
  );
});
