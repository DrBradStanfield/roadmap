// Clarity records classes, styles, attributes and masked text length.
// Keep tier colours off DOM styles and classes. Pad each result field to a fixed length.
import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { BP_TIER_SHORT, type BpTier } from '@roadmap/health-core/bp-tier';
import { localDay } from '@roadmap/health-core/merge';
import { typedText } from '@roadmap/health-core/typed-number';
import { formatShortDate } from '../lib/constants';
import { trackProductEvent } from '../lib/server-api';
import { blockNonIntegerKeys } from '../lib/blood-test-cell';
import { useBpPair } from '../lib/useBpPair';
import { useSaveOnLeave } from '../lib/useSaveOnLeave';
import { useOnPageHide } from '../lib/page-hide';
import { averageOf, bpPageView, expectedOn, readReading, recordPair, resultFor, rowsOn, savePair, savesFrom, stale, transition, type Ids, type Result, type SaveOutcome, type Saves, type Typed } from './blood-pressure';
import { counts, entryFrom, transition as entryTransition } from './bp-entry';
import { safeHref } from './body-measures';
import { FollowErase, useTreeErase } from './FollowErase';
import { NEXT_STEP_DEFAULT, type WidgetProps } from './WaistToHeight';
import { PILL, canvasDraws, drawPill, fixed } from './WidgetResults';

export const WIDTH = { value: 7, tier: Math.max(...Object.values(BP_TIER_SHORT).map((label) => label.length)), advice: 1000 } as const;
export const spelledOut = (text: string | undefined) => text?.replace(/^Your BP of /, 'Your blood pressure of ');
const TONE: Record<BpTier, keyof typeof PILL> = { normal: 'green', elevated: 'amber', stage1: 'amber', stage2: 'red', crisis: 'red' };

const NONE: Ids = { sys: null, dia: null };
const LABEL = { sys: 'Systolic', dia: 'Diastolic' } as const;

function ReadingBoxes({ index, typed, note, onChange, onEnter, next, sysRef }: {
  index: number; typed: Typed; note: string | null;
  onChange: (typed: Typed) => void; onEnter: () => void;
  next?: () => HTMLInputElement | null; sysRef: React.RefObject<HTMLInputElement>;
}) {
  const id = useId();
  const pair = useBpPair({
    sys: typed.sys, dia: typed.dia, next, onEnter,
    onSysChange: (sys) => onChange({ ...typed, sys }), onDiaChange: (dia) => onChange({ ...typed, dia }),
  });
  const errorId = (h: 'sys' | 'dia') => `${id}-${h}-error`;
  const diaOwn = pair.diaError && pair.diaError !== pair.sysError ? pair.diaError : undefined;
  const box = (h: 'sys' | 'dia') => {
    const error = h === 'sys' ? pair.sysError : diaOwn;
    const invalid = !!(h === 'sys' ? pair.sysError : pair.diaError);
    const described = [invalid ? (h === 'dia' && !diaOwn ? errorId('sys') : errorId(h)) : '', note ? `${id}-day` : ''].filter(Boolean).join(' ') || undefined;
    return (
      <div className="health-field">
        <label htmlFor={`${id}-${h}`}>{LABEL[h]}</label>
        <input id={`${id}-${h}`} ref={h === 'sys' ? sysRef : pair.diaRef} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off"
          value={typed[h]} onChange={(e) => (h === 'sys' ? pair.handleSysChange : pair.handleDiaChange)(e.target.value)}
          onBeforeInput={pair.onBeforeInput} onKeyDown={(e) => { blockNonIntegerKeys(e); pair.onKey(e); }} onBlur={pair.settle} aria-invalid={invalid} aria-describedby={described} />
        {error && <span id={errorId(h)} className="error-message">{error}</span>}
      </div>
    );
  };
  return (
    <fieldset className="hr-widget-reading">
      <legend>Reading {index + 1} <small>({index > 0 ? 'mmHg, optional' : 'mmHg'})</small></legend>
      <div className="hr-widget-row">{box('sys')}{box('dia')}</div>
      {note && <span id={`${id}-day`} className="hr-widget-day">{note}</span>}
    </fieldset>
  );
}

function BpResults({ result }: { result: Result | null }) {
  const pill = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const tier = result ? result.tier ?? 'none' : null;
  useLayoutEffect(() => {
    // Minors have no stage. Only canvas support may determine the span class.
    if (tier) setDrawn(tier === 'none' ? canvasDraws(pill.current) : drawPill(pill.current, BP_TIER_SHORT[tier], PILL[TONE[tier]], true));
  }, [tier]);
  return (
    <output className="hr-widget-results" aria-live="polite">
      {result && (
        <div className="hr-widget-res">
          <div className="hr-widget-bp">
            <div className="hr-widget-k">Average blood pressure</div>
            <div className="hr-widget-v">{fixed(`${result.pair.sys}/${result.pair.dia}`, WIDTH.value)}<small className="hr-widget-mmhg"> mmHg</small></div>
            <canvas ref={pill} className="hr-widget-pill hr-widget-bp-pill" aria-hidden="true" />
            <span className={drawn ? 'hr-widget-sr' : 'hr-widget-status'}>{fixed(result.tier ? BP_TIER_SHORT[result.tier] : '', WIDTH.tier)}</span>
          </div>
          {/* One element hides the paragraph count. The hidden attribute and page height reveal card presence.
              Keep the words and length masked. */}
          <div className="hr-widget-advice" hidden={!result.card}>{fixed(spelledOut(result.card?.description), WIDTH.advice)}</div>
        </div>
      )}
    </output>
  );
}

export function BloodPressureWidget(props: WidgetProps) {
  // Counted above FollowErase so remounting after an erase does not fire a second view event.
  useEffect(() => {
    if (bpPageView.mounted++ === 0) { bpPageView.savedCounted = false; trackProductEvent('bp_widget_viewed'); }
    return () => { bpPageView.mounted--; };
  }, []);
  return <FollowErase><BloodPressureForm {...props} /></FollowErase>;
}

function BloodPressureForm({ nextUrl, nextLabel, navigate = (href) => window.location.assign(href) }: WidgetProps) {
  // Saves write under this mount's erase token or not at all.
  const erase = useTreeErase();
  // The prefill shows whole mmHg. Never mix it with typed readings or save it back.
  const [start] = useState(recordPair);
  const [entry, sendEntry] = useReducer(entryTransition, null, () => entryFrom(start && { sys: typedText('systolic_bp', start.pair.sys), dia: typedText('diastolic_bp', start.pair.dia) }));
  const { readings } = entry;
  const sysRefs = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)] as const;
  const form = useRef<HTMLFormElement>(null);
  const saves = useRef<Saves>(savesFrom({ day: localDay(new Date()), ids: start?.day === localDay(new Date()) ? start.ids : NONE, asOf: 0 }));
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  // Never average readings from different days. A queued save keeps its own day.
  const today = localDay(new Date());
  const read = useMemo(() => readings.map((typed, i) => (counts(entry, i as 0 | 1, today) ? readReading(typed) : { kind: 'blank' as const })), [entry, today]);
  const pairs = read.flatMap((r) => (r.kind === 'pair' ? [r.pair] : []));
  const key = pairs.map((p) => `${p.sys}/${p.dia}`).join(' ');
  const result = useMemo(() => (pairs.length > 0 ? resultFor(pairs) : null), [key]);

  // `atOnce` starts the write without waiting for the queue. It can still fail.
  const save = (atOnce = false): Promise<boolean> => {
    const s = saves.current;
    if (s.edits <= s.kept || pairs.length === 0) return queue.current.then(() => true, () => true);
    // Another reading's error blocks even a complete pair. A settled unkept edit was dropped.
    if (read.some((r) => r.kind === 'error') || s.kind === 'settled') return Promise.resolve(false);
    const seq = s.edits, pair = averageOf(pairs), day = localDay(new Date());
    const run = async (): Promise<boolean> => {
      if (seq <= saves.current.dropped) return false;
      if (stale(saves.current)) saves.current = transition(saves.current, { type: 'reread', seq, day, ids: rowsOn(day) });
      const out = await savePair(pair, day, expectedOn(saves.current, day), erase).catch((): SaveOutcome => ({ kind: 'failed' }));
      // With atOnce, a changed pair may be from an earlier unanswered save. Keep the edit for the next save.
      if (out.kind === 'changed') { if (!atOnce) saves.current = transition(saves.current, { type: 'dropped', seq }); return false; }
      if (out.kind === 'failed') { if (out.ids) saves.current = transition(saves.current, { type: 'failed', seq, day, ids: out.ids }); return false; }
      saves.current = transition(saves.current, { type: 'kept', seq, day, ids: out.ids });
      if (!bpPageView.savedCounted) { bpPageView.savedCounted = true; trackProductEvent('bp_widget_saved'); }
      return true;
    };
    const next = atOnce ? run() : queue.current.then(run);
    queue.current = (atOnce ? Promise.all([queue.current, next]) : next).catch(() => false);
    return next.catch(() => false);
  };
  useSaveOnLeave(form, () => { void save(); });
  // A tab can close without a leave event. Start the save before the page-hide write.
  useOnPageHide((closing) => { if (closing) void save(true); });
  const follow = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const to = e.currentTarget.getAttribute('href')!;
    if (await save()) navigate(to);
  };

  const change = (i: 0 | 1) => (typed: Typed) => {
    saves.current = transition(saves.current, { type: 'typed' });
    form.current?.closest('.hr-widget')?.classList.remove('hr-widget--saved');
    sendEntry({ type: 'typed', index: i, typed, day: localDay(new Date()) });
  };
  const note = entry.phase === 'prefilled' && start && start.day !== localDay(new Date()) ? `from ${formatShortDate(start.day)}` : null;
  const href = safeHref(nextUrl);

  return (
    <form ref={form} className="hr-widget-form" onSubmit={(e) => e.preventDefault()} noValidate>
      <ReadingBoxes index={0} typed={readings[0]} note={note} onChange={change(0)} onEnter={() => { void save(); }} sysRef={sysRefs[0]} next={() => sysRefs[1].current} />
      <ReadingBoxes index={1} typed={readings[1]} note={null} onChange={change(1)} onEnter={() => { void save(); }} sysRef={sysRefs[1]} />
      <BpResults result={result} />
      {result && href && <a className="hr-widget-next" href={href} onClick={follow}>{nextLabel?.trim() || NEXT_STEP_DEFAULT}</a>}
    </form>
  );
}
