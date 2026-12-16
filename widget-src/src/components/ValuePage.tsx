// A value's page (US-62 AC10), opened from its My health row: the
// chart, the full history, Add and Correct. Built on what exists: the chart
// is the history panel's (lazy, as the lightbox loads it), each saved value
// is the grids' saved-value editor (ValueCell), a core Add goes through the
// grids' save (`SaveTask` → HealthTool → matrix-save), and a lab test's Add
// is the grid's own AddLabTest. No save path of its own.

import { Suspense, useEffect, useId, useMemo, useReducer, useRef, useState, type MutableRefObject } from 'react';
import { type ApiMeasurement, BLOOD_PRESSURE_LABEL, METRIC_LABELS } from '@roadmap/health-core/mappings';
import { type CellUnit, cellFromSI, cellLabel, cellText, cellToSI } from '@roadmap/health-core/cell-unit';
import type { MetricType } from '@roadmap/health-core/units';
import { RANGE_NOT_DIAGNOSIS, rangeShown, type StatTile } from '@roadmap/health-core/stat-tiles';
import { PRESSURE_ORDER, pressureInverted } from '@roadmap/health-core/validation';
import { pressureBoxText, sameAsTyped, typedText } from '@roadmap/health-core/typed-number';
import { pressureStillSaves } from '@roadmap/health-core/pressure-box-wait';
import { parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { localDay } from '@roadmap/health-core/merge';
import { groupLabValues, savedLabText } from '@roadmap/health-core/lab-series';
import { limitText, LIMIT_NOT_GRADED } from '@roadmap/health-core/lab-limits';
import { limitUngraded, pressureStatus, valueStatus } from '@roadmap/health-core/row-grade';
import { rowTarget } from '@roadmap/health-core/row-target';
import { creatinineLinkShows } from '@roadmap/health-core/egfr-links';
import { LAB_EGFR, TILE_PAGES, type ValueSubject } from '@roadmap/health-core/plan-rows';
import { blockBadNumericKeys, blockNonIntegerKeys, bpSysAdvance, mayStillFit, readTypedValue, refuseTypedPast, sameAsSaved, savedCellText, validateTypedValue } from '../lib/blood-test-cell';
import { activeRowIndex, slotOf, type CorrectFn, type Refused, type SaveTask } from '../lib/matrix-save';
import { pressureReadings, readingsOf, type DayReading } from '@roadmap/health-core/day-readings';
import { chartTimestamp, formatShortDate } from '../lib/constants';
import { getShownErase } from '../lib/roadmap-data';
import { withClaim } from '../lib/sync-claim';
import { focusDropped } from '../lib/dropped-focus';
import { ADD_READY, transition } from '../lib/value-add-machine';
import { draftDay, draftOn, transition as draftTransition, typedInOther, type DraftEvent, type ValueEntryDraft } from '@roadmap/health-core/value-entry-draft';
import { ErrorBoundary } from './ErrorBoundary';
import { scrollToTop } from '../lib/reveal';
import { useIsMobile } from '../lib/useIsMobile';
import { useAutoAdvance } from '../lib/useAutoAdvance';
import { useRangeWait } from '../lib/useRangeWait';
import { ValueCell, useLiveRegion } from './MatrixSavedCells';
import { AddLabTest } from './AddLabTest';
import { isLabEgfr, pressureText, subjectKey, tintOf, type RowContext } from './MyDataRows';
import { PlanTile } from './PlanCards';
import { historyLazy } from './history-chunk';
import type { ApiLabValue } from '../lib/api-types';

// The chart library loads with the chart, never with the form (as the history lightbox loads it).
const timeSeriesChart = historyLazy('TimeSeriesChart');
const mixedUnitsNote = historyLazy('MixedUnitsNote');

interface ValuePageProps {
  subject: ValueSubject;
  /** The vitals and blood-test rows, as the grids read them. */
  history: ApiMeasurement[];
  labValues: ApiLabValue[];
  ctx: RowContext;
  /** The plan's tiles: each one's explainer shows on its row's page (US-62 AC26). */
  tiles: StatTile[];
  /** The grids' save: one task per cell, refused slots answered (matrix-save). */
  onSave: (tasks: SaveTask[], erase?: string) => Promise<Refused>;
  onCorrect?: CorrectFn;
  onLabAdded?: () => void;
  onClose: () => void;
  /** Opens another value's page: creatinine's and the lab eGFR's link to each other (US-73 AC7). */
  onOpen: (subject: ValueSubject) => void;
  /** Set while the Add form holds unsaved typing, so leaving can ask first. */
  dirtyRef: MutableRefObject<boolean>;
  /** A weight about to be added: the onboarding's answer, as the weight box gives it (US-62 AC13). */
  onWeightAnswered?: () => void;
}

export function ValuePage({ subject, history, labValues, ctx, tiles, onSave, onCorrect, onLabAdded, onClose, onOpen, dirtyRef, onWeightAnswered }: ValuePageProps) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  // The page opens at its own top (Back), clear of the theme's sticky header, with its title
  // focused, so a screen reader starts here.
  const pageRef = useRef<HTMLElement>(null);
  useEffect(() => {
    scrollToTop(pageRef.current);
    titleRef.current?.focus({ preventScroll: true });
  }, []);
  const [say, messages] = useLiveRegion('md-page-messages');

  // The lab tests' series, grouped once: this page's, and whether the lab eGFR is held.
  const series = useMemo(() => groupLabValues(labValues).flatMap(g => g.series), [labValues]);
  const lab = subject.kind === 'lab' ? series.find(s => s.seriesKey === subject.seriesKey) : undefined;
  const metric = subject.kind === 'core' ? subject.metric : null;
  const unit = metric ? ctx.unitOf(metric) : 'si';
  const pageKey = subjectKey(subject);
  const pageTiles = (TILE_PAGES[pageKey] ?? []).flatMap(key => tiles.filter(t => t.key === key));
  // A lab eGFR can always be reached and corrected, whichever eGFR the row shows (US-73 AC7).
  const labEgfrHeld = series.some(s => s.seriesKey === LAB_EGFR);
  const label = subject.kind === 'bp' ? BLOOD_PRESSURE_LABEL : metric ? METRIC_LABELS[metric] ?? metric : lab?.label ?? '';
  const latestLab = lab && labValues.find(v => v.id === lab.points[lab.points.length - 1].id);
  const target = subject.kind === 'bp' ? rowTarget('blood_pressure', 'si', ctx.grading, ctx.plan)
    : metric ? rowTarget(metric, unit, ctx.grading, ctx.plan)
    : latestLab ? rowTarget({ referenceLow: latestLab.referenceLow, referenceHigh: latestLab.referenceHigh }, 'si', null, null)
    : null;

  const readings: DayReading[] = subject.kind === 'bp' ? pressureReadings(history)
    : metric ? readingsOf(history, metric)
    : [...(lab?.points ?? [])].reverse().map(p => ({ day: p.recordedAt.slice(0, 10), id: p.id, value: p.value, comparator: p.comparator }));

  // The chart's points, oldest first, in the units shown; a pressure draws both halves.
  const charts = useMemo(() => {
    // A limit is a hollow dot at its bound, read with its symbol (US-12 AC20).
    const series = (rows: DayReading[], y: (r: DayReading) => number, limit?: (r: DayReading) => string) => [...rows].reverse()
      .map(r => ({ x: chartTimestamp(r.day), y: y(r), ...(r.comparator && limit ? { limit: limit(r) } : {}) }));
    // Each line in its row's colour (`tintOf`), as the iPhone's metric page draws it.
    // A pressure's line per half: each half is hollow where it alone was printed as a limit (US-12 AC20a).
    const half = (r: DayReading) => limitText(r.value, 0, r.comparator!);
    if (subject.kind === 'bp') return [
      { title: 'Systolic', data: series(readings, r => r.value, half), unit: 'mmHg', color: tintOf('blood_pressure') },
      { title: 'Diastolic', data: series(readings.map(r => ({ day: r.day, ...r.dia! })), r => r.value, half), unit: 'mmHg', color: tintOf('diastolic_bp') },
    ];
    if (metric) return [{ title: label, data: series(readings, r => cellFromSI(metric, r.value, unit), r => savedCellText(metric, r.value, unit, r.comparator)), unit: cellLabel(metric, unit), color: tintOf(metric) }];
    return lab && !lab.mixedUnits ? [{ title: label, data: series(readings, r => r.value, r => savedLabText(r.value, r.comparator)), unit: lab.unit, color: tintOf(null) }] : [];
  }, [history, labValues, subject, unit]);
  // Taken once per opening: a chart that failed to load asks again on the next (US-62 AC53).
  const [TimeSeriesChart] = useState(timeSeriesChart);
  const [MixedUnitsNote] = useState(mixedUnitsNote);

  // Correct on a pressure fills the Add form with its day: a pressure is one reading, corrected whole.
  // The form's draft, the reading it was opened at included, is one named state (value-entry-draft).
  const [draft, sendDraft] = useReducer(draftTransition, localDay(new Date()), draftOn);
  // Once it saves, a focus still in its form goes to the saved day's Correct button, kept by day
  // across the record's new rows, or to the title if that day is not on the page (US-03 AC10, H302).
  // Another day's Correct pressed meanwhile keeps its own form. This focus scrolls on purpose: the form sits
  // above the history, so the Correct button pressed is usually off screen when the save lands, and the
  // scroll takes the person back to it (WebKit probe 2026-12-02: oldest of 30 readings, 2482px below the view).
  const correctButtons = useRef(new Map<string, HTMLButtonElement>());
  const corrected = (day: string, focusInForm: boolean) => {
    if (draft.opened && focusInForm) (correctButtons.current.get(day) ?? titleRef.current)?.focus();
  };

  // The page leads with the latest value, the iPhone's metric page (design review 2026-11-06).
  // A lab result's row is kept by the time it was recorded, which a correction keeps, so the
  // correction's new row keeps the focus (US-04 AC7a); results recorded at one moment keep their ids.
  // Each result's key and unit, worked out in one pass over the series (US-62 AC57).
  const labPoints = useMemo(() => {
    const atCount = new Map<string, number>();
    for (const p of lab?.points ?? []) atCount.set(p.recordedAt, (atCount.get(p.recordedAt) ?? 0) + 1);
    const byId = new Map<string, { key: string; unit: string }>();
    for (const p of lab?.points ?? []) if (!byId.has(p.id)) byId.set(p.id, { key: p.recordedAt && atCount.get(p.recordedAt) === 1 ? p.recordedAt : p.id, unit: p.unit });
    return byId;
  }, [lab]);
  const unitOfPoint = (id: string) => (lab?.mixedUnits ? labPoints.get(id)?.unit : lab?.unit);
  const labKey = (id: string) => labPoints.get(id)?.key ?? id;
  const shownUnit = (r: DayReading) => (subject.kind === 'bp' ? 'mmHg' : metric ? cellLabel(metric, unit) : unitOfPoint(r.id));
  const latest = readings[0];
  const latestText = latest && (subject.kind === 'bp' ? pressureText(latest)
    : metric ? savedCellText(metric, latest.value, unit, latest.comparator) : savedLabText(latest.value, latest.comparator));
  // The ideal weight tile says the weight page's target: the line would say it twice.
  const targetShown = target?.bare && !pageTiles.some(t => t.key === 'ibw');
  const pointer = window.matchMedia?.('(pointer: fine)').matches ? 'Click' : 'Tap';
  // A phone has no Settings button: its Account tab holds the units (US-62 AC34).
  const unitsHome = useIsMobile() ? 'Account' : 'Settings';

  return (
    <section className="md-page" aria-labelledby={titleId} ref={pageRef}>
      <button type="button" className="md-back" onClick={onClose}>‹ Back</button>
      <h3 id={titleId} ref={titleRef} tabIndex={-1} className="health-section-title md-page-title">{label}</h3>
      {latest && (
        <p className="md-page-latest">
          <span className="md-page-latest-value">{latestText}</span> <span className="md-page-latest-unit">{shownUnit(latest)}</span>
          <span className="md-page-latest-day">{formatShortDate(latest.day)}</span>
        </p>
      )}
      {targetShown && <p className="md-page-target">{target.full}</p>}
      {pageTiles.length > 0 && <div className="stats-grid md-page-tiles">{pageTiles.map(tile => <PlanTile key={tile.key} tile={tile}/>)}</div>}
      {pageTiles.some(rangeShown) && <p className="md-page-range">{RANGE_NOT_DIAGNOSIS}</p>}
      {pageKey === 'creatinine' && labEgfrHeld && (
        <button type="button" className="md-foot-btn md-page-link" onClick={() => onOpen({ kind: 'lab', seriesKey: LAB_EGFR })}>Lab eGFR results</button>
      )}
      {isLabEgfr(subject) && creatinineLinkShows([...activeRowIndex(history).values()]) && (
        <button type="button" className="md-foot-btn md-page-link" onClick={() => onOpen({ kind: 'core', metric: 'creatinine' })}>Creatinine</button>
      )}

      {readings.length > 0 && (
        // A chart that cannot load (offline, its chunk refused) or throws while drawing says so in its place only (US-62 AC37).
        <ErrorBoundary feature="value_page_chart" fallback={
          <p className="md-page-empty">The chart could not load. Check your connection, then reload the page to see it.</p>
        }>
          <Suspense fallback={<p className="history-loading">Loading chart…</p>}>
            {lab?.mixedUnits && <MixedUnitsNote label={label} units={[...new Set(lab.points.map(p => p.unit))]}/>}
            {charts.map(c => <TimeSeriesChart key={c.title} title={c.title} showTitle={c.title !== label} data={c.data} unit={c.unit} color={c.color}/>)}
          </Suspense>
        </ErrorBoundary>
      )}

      <h4 className="md-page-subtitle">Add a value</h4>
      {subject.kind === 'lab'
        ? latestLab && <AddLabTest onAdded={onLabAdded ?? (() => {})} labValues={labValues} coreValues={history} onCorrect={onCorrect}
                                   preset={{ metricName: latestLab.metricName, unit: lab!.unit }} dirtyRef={dirtyRef}/>
        : <AddValue key={draft.form} metric={metric} history={history} unit={unit} draft={draft} send={sendDraft}
                    onSave={onSave} say={say} onDone={corrected} dirtyRef={dirtyRef} onWeightAnswered={onWeightAnswered}/>}

      <h4 className="md-page-subtitle">History</h4>
      {/* A reading's day is named from the text that shows it, never an attribute (US-09 AC7l). */}
      {subject.kind === 'bp' && <span id={`${titleId}correct`} hidden>Correct the reading of</span>}
      {readings.length === 0 ? <p className="md-page-empty">No values yet.</p> : (
        <ul className="md-history">
          {readings.map((r, i) => (
            // A day's row is kept by its day, so a correction's new row keeps the focus (US-04 AC7).
            <li key={subject.kind === 'lab' ? labKey(r.id) : r.day} className="md-history-row">
              <span id={`${titleId}day${i}`} className="md-history-day">{formatShortDate(r.day)}</span>
              {subject.kind === 'bp' ? (
                <span className="md-history-bp">
                  <PressureValue reading={r} ctx={ctx}/>
                  <button type="button" className="md-history-correct" onClick={() => sendDraft({ type: 'opened', reading: r, rows: dayRows(history, PAIR, r.day), erase: getShownErase() })}
                          ref={el => { if (el) correctButtons.current.set(r.day, el); else correctButtons.current.delete(r.day); }}
                          aria-labelledby={`${titleId}correct ${titleId}day${i}`}>Correct</button>
                </span>
              ) : metric ? (
                <CoreValue metric={metric} unit={unit} reading={r} ctx={ctx} onCorrect={onCorrect} say={say}/>
              ) : (
                <ValueCell value={r.value} comparator={r.comparator} unit={unitOfPoint(r.id)}
                           rowId={r.id} status={null} pinned={false} onCorrect={onCorrect} say={say}/>
              )}
            </li>
          ))}
        </ul>
      )}
      {metric && readings.length > 0 && <p className="md-page-hint">{pointer} a value to correct it.</p>}
      {subject.kind !== 'lab' && <p className="md-page-hint">To change units, use {unitsHome} or All results as a table.</p>}
      {messages}
    </section>
  );
}

/** A history row's core value: its grade, and the limit note only when the plan's rule leaves a
 *  limit ungraded, so the colour and the note always agree (US-12 AC21). */
function CoreValue({ metric, unit, reading, ctx, onCorrect, say }: {
  metric: MetricType; unit: CellUnit; reading: DayReading; ctx: RowContext; onCorrect?: CorrectFn; say: (m: string) => void;
}) {
  const status = valueStatus(metric, reading.value, ctx, reading.comparator);
  return <ValueCell metric={metric} display={unit} unit={cellLabel(metric, unit)} grading={ctx.grading} value={reading.value} comparator={reading.comparator} rowId={reading.id}
                    status={status} ungraded={limitUngraded(metric, status, ctx, reading)} pinned={false} onCorrect={onCorrect} say={say}/>;
}

/** A history row's blood pressure, coloured as graded; a limit pair the rule leaves ungraded says why. */
function PressureValue({ reading, ctx }: { reading: DayReading; ctx: RowContext }) {
  const status = pressureStatus(reading, ctx);
  const ungraded = limitUngraded('blood_pressure', status, ctx, reading);
  return (
    <span className={`md-history-value md-status-${status ?? 'none'}`} title={ungraded ? LIMIT_NOT_GRADED : undefined}>
      {pressureText(reading)} mmHg{ungraded && <span className="hr-sr-only">, {LIMIT_NOT_GRADED}</span>}
    </span>
  );
}

/** The Add form's boxes; a pressure's two by their metric. */
type Box = 'value' | 'sys' | 'dia';
const BOX_METRIC = { sys: 'systolic_bp', dia: 'diastolic_bp' } as const;
const PAIR = ['systolic_bp', 'diastolic_bp'] as const;
/** The active row of each metric on `day`. */
const dayRows = (history: ApiMeasurement[], metrics: readonly MetricType[], day: string) => {
  const index = activeRowIndex(history);
  return metrics.map(m => index.get(slotOf(day, m)) ?? null);
};

/** Add a core value or a blood pressure. One active value per (metric, day):
 *  a day that holds one already is corrected, never given a second (US-03
 *  AC2), through the `expected` row as the grids' cells name theirs; a day
 *  changed meanwhile on another device is refused (`changed`). */
function AddValue({ metric, history, unit, draft, send: sendDraft, onSave, say, onDone, dirtyRef, onWeightAnswered }: {
  metric: MetricType | null; history: ApiMeasurement[]; unit: ReturnType<RowContext['unitOf']>;
  draft: ValueEntryDraft; send: (event: DraftEvent) => void;
  onSave: (tasks: SaveTask[], erase?: string) => Promise<Refused>; say: (message: string) => void;
  /** An ok save of `day`; `focusInForm`: the focus was in the form, or dropped (the body, or a container such as a theme's `<main>`), where a control of its own can leave it. */
  onDone: (day: string, focusInForm: boolean) => void;
  /** True while the form holds text the person typed and has not saved. */
  dirtyRef: MutableRefObject<boolean>;
  onWeightAnswered?: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const today = localDay(new Date());
  const { entry } = draft;
  const date = draftDay(entry);
  // What the person typed in each box; null: untouched, which shows the day's saved pair (US-03 AC13).
  const [typedSys, typedDia] = entry.phase === 'typed' ? [entry.text, entry.dia] : [null, null];
  // Ready (with its alert line) or saving: one named state (lib/value-add-machine).
  const [form, send] = useReducer(transition, ADD_READY);
  const claim = useRef(false); // seen by a second Add in the same render, as `form` is not
  // Correct on a history row brings the form to that reading.
  const firstRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (draft.opened) firstRef.current?.focus(); }, []);
  // The systolic moves on to the diastolic as the grid's pressure cell does (US-02 AC6, AC6c; Codex R2, H71).
  const diaRef = useRef<HTMLInputElement>(null);
  const advanceToDia = useAutoAdvance();

  const metrics = metric ? [metric] : PAIR;
  const rowsOn = (day: string) => dayRows(history, metrics, day);
  // The rows the form expects under its day, frozen when the person picks the
  // day or starts typing, as a grid cell's draft names its row (US-03 AC8): a
  // value another device writes there afterwards is never silently corrected;
  // the save answers `changed` and writes nothing.
  // The erase it began under travels with the save, so an erase landing
  // meanwhile refuses it (US-16 AC2a).
  const seen = entry.phase === 'blank' ? null : entry.seen;
  const held = seen ? seen.rows : rowsOn(date);
  // After each `changed` answer the rows are read from the render that shows the save's re-read, never the press's (US-62 AC10d).
  const [refusals, countRefusal] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { if (refusals) sendDraft({ type: 'refused', form: draft.form, rows: rowsOn(date), erase: getShownErase() }); }, [refusals]);
  // The number typed is in the unit shown as it was typed. Another device's
  // unit choice (Lp(a)'s is in the record) would read it in the new one, so
  // the form clears and says so, as the grid's editor does (US-05 AC2).
  // Each box's range error as it is typed, the table cell's words and wait (US-02 AC9, AC18); a blood pressure half
  // waits by the grid's rule, beside the other half as it reads now (`pressureStillSaves`, US-03 AC16).
  const rangeWait = useRangeWait();
  const errorId = useId();
  const check = (box: Box, typedText: string) => validateTypedValue(box === 'value' ? metric! : BOX_METRIC[box], typedText, box === 'value' ? unit : 'si');
  const stillFits = (box: Box, typedText: string) => {
    const { range } = check(box, typedText);
    return box === 'value' ? mayStillFit(typedText, range.min, range.max)
      : pressureStillSaves(typedText, range, parseLocalisedNumber(box === 'sys' ? dia : text), box === 'sys');
  };
  const waits = (box: Box, typedText: string) => rangeWait.waits(box, typedText) && (box === 'value' || stillFits(box, typedText));
  const boxError = (box: Box, typedText: string) => {
    const { error } = check(box, typedText);
    return error && !waits(box, typedText) ? error : null;
  };
  const typed = (box: Box, value: string) => {
    rangeWait.typed(box, value, stillFits(box, value));
    sendDraft({ type: 'typed', box: box === 'dia' ? 'dia' : 'text', value, rows: rowsOn(date), erase: getShownErase(), unit });
    send({ type: 'edited' });
  };
  // A blood pressure half takes the pressure rule's text, or refuses the change, as the grid's halves do (US-02 AC20).
  const typedHalf = (box: 'sys' | 'dia', old: string, next: string): string | null => {
    const value = pressureBoxText(old, next);
    if (value === old) return null;
    typed(box, value);
    return value;
  };
  useEffect(() => {
    if (!typedInOther(entry, unit)) return;
    sendDraft({ type: 'unitChanged', unit });
    send({ type: 'unitChanged' });
  }, [unit]);
  // The day's saved pair as the boxes show it, or empty: an untouched box shows its half, so a
  // correction changes one number and keeps the other (US-03 AC13). A core value starts empty.
  const saved = !metric && held[0] && held[1] ? held.map((r, i) => typedText(metrics[i], r!.value)) : ['', ''];
  const [text, dia] = [typedSys ?? saved[0], typedDia ?? saved[1]];
  dirtyRef.current = metric ? text !== '' : (text !== '' || dia !== '') && (text !== saved[0] || dia !== saved[1]);
  useEffect(() => () => { dirtyRef.current = false; }, []);
  const taken = held.some(Boolean);
  const takenText = !taken ? '' : metric ? `${savedCellText(metric, held[0]!.value, unit, held[0]!.comparator)} ${cellLabel(metric, unit)}`
    : held[0] && held[1] ? `${Math.round(held[0].value)}/${Math.round(held[1].value)} mmHg` : 'part of a reading';

  const parse = (): Record<string, number> | string => {
    if (!date || date > today) return 'Choose a day up to today.';
    if (metric) {
      const fault = text === '' ? 'Enter a value' : validateTypedValue(metric, text, unit).error;
      return fault ?? { [metric]: cellToSI(metric, readTypedValue(metric, text, unit)!, unit) };
    }
    const fault = (text === '' || dia === '' ? 'Enter both numbers' : null)
      ?? validateTypedValue('systolic_bp', text, 'si').error ?? validateTypedValue('diastolic_bp', dia, 'si').error;
    if (fault) return fault;
    const values = { systolic_bp: readTypedValue('systolic_bp', text, 'si')!, diastolic_bp: readTypedValue('diastolic_bp', dia, 'si')! };
    return pressureInverted(values.systolic_bp, values.diastolic_bp) ? PRESSURE_ORDER : values;
  };

  const add = () => withClaim(claim, async () => {
    rangeWait.settle();
    const values = parse();
    if (typeof values === 'string') { send({ type: 'faulted', message: values }); return; }
    send({ type: 'sent' });
    let unchanged: boolean;
    let refused: Refused;
    try {
      const expected = Object.fromEntries(metrics.map((m, i) => [m, held[i]?.id ?? null]));
      // The same number again writes nothing (matrix-save's `sameAsSaved`), so say so.
      unchanged = held.every((row, i) => {
        if (!row) return false;
        const m = metrics[i];
        return metric ? sameAsSaved(readTypedValue(m, text, unit)!, cellText(m, row.value, unit), values[m], row.value)
          : sameAsTyped(m, row.value, values[m]);
      });
      // Before the save, as the weight box answers as it is typed: the step is counted when the save's
      // re-read raises the stage, and a refused save's re-read clears the answer (Codex R1, H71).
      if (metric === 'weight') onWeightAnswered?.();
      refused = await onSave([{ date, values, expected, unit }], seen?.erase ?? getShownErase());
    } catch (e) {
      // A throw anywhere gives the Add button back, says nothing (lead H128), and still escapes.
      send({ type: 'threw' });
      throw e;
    }
    const [why] = refused.values();
    send({ type: 'settled', why: why ?? null });
    if (why) {
      // The form now shows what is there, so the next press is a deliberate correction of it.
      if (why === 'changed') countRefusal();
      return;
    }
    say(unchanged ? 'No change.' : taken ? 'Corrected.' : 'Added.');
    const focused = document.activeElement;
    const focusInForm = !!formRef.current && (formRef.current.contains(focused) || focusDropped(formRef.current));
    sendDraft({ type: 'saved', form: draft.form, today });
    onDone(date, focusInForm);
  });

  // Read-only, not disabled, while the save runs: the focus and the keyboard stay, and the
  // clear on ok wipes nothing typed after the press (H301, US-03 AC2b).
  const saving = form.kind === 'saving';
  // The refusal Add answered, then each box's own error, each said once; a box is described by its line.
  // A pair the wrong way up shows before Add, as in the grid, and waits as a range error does (US-03 AC16).
  const order = !metric && !waits('sys', text) && !waits('dia', dia) && pressureInverted(parseLocalisedNumber(text), parseLocalisedNumber(dia)) ? PRESSURE_ORDER : null;
  const [valueError, sysError, diaError] = metric ? [boxError('value', text), null, null] : [null, boxError('sys', text) ?? order, boxError('dia', dia) ?? order];
  const alert = form.kind === 'ready' ? form.message : null;
  const lines = [...new Set([alert, valueError, sysError, diaError].filter((m): m is string => !!m))];
  const box = (error: string | null) => ({ 'aria-invalid': !!error, 'aria-describedby': error ? `${errorId}${lines.indexOf(error)}` : undefined, onBlur: rangeWait.settle });
  return (
    <form ref={formRef} className="md-add" noValidate onSubmit={e => { e.preventDefault(); void add(); }}>
      <label className="md-add-field">
        <span>Date</span>
        <input type="date" value={date} max={today} readOnly={saving} onChange={e => {
          // A typed number is never shown beside another day's: its untouched partner empties (US-03 AC13).
          sendDraft({ type: 'dayPicked', day: e.target.value, rows: rowsOn(e.target.value), erase: getShownErase() });
          send({ type: 'edited' });
        }}/>
      </label>
      {metric ? (
        <label className="md-add-field">
          <span>Value</span>
          <span className="md-add-input">
            <input type="text" inputMode="decimal" value={text} readOnly={saving} onKeyDown={blockBadNumericKeys} onBeforeInput={refuseTypedPast('value')} onChange={e => typed('value', e.target.value)} {...box(valueError)}/>
            <span className="md-add-unit">{cellLabel(metric, unit)}</span>
          </span>
        </label>
      ) : (
        <div className="md-add-field">
          <span>Reading</span>
          <span className="md-add-input">
            <input ref={firstRef} type="text" inputMode="numeric" aria-label="Systolic (top number)" value={text} readOnly={saving} onKeyDown={blockNonIntegerKeys} onBeforeInput={refuseTypedPast('pressure')}
                   {...box(sysError)} onChange={e => {
                     const v = typedHalf('sys', text, e.target.value);
                     if (v === null) return;
                     const adv = bpSysAdvance(v, dia);
                     advanceToDia(adv !== 'stay' ? { ambiguous: adv === 'defer', advance: () => diaRef.current?.focus() } : null);
                   }}/>
            <span aria-hidden="true">/</span>
            <input ref={diaRef} type="text" inputMode="numeric" aria-label="Diastolic (bottom number)" value={dia} readOnly={saving} onKeyDown={blockNonIntegerKeys} onBeforeInput={refuseTypedPast('pressure')}
                   onChange={e => typedHalf('dia', dia, e.target.value)} {...box(diaError)}/>
            <span className="md-add-unit">mmHg</span>
          </span>
        </div>
      )}
      {taken && <p className="md-add-note">This day has {takenText} already. Saving corrects it.</p>}
      {/* Keyed by its role, so a box's line that Add then answers is announced as a new alert. */}
      {lines.map((m, i) => <p key={`${m === alert}${m}`} id={`${errorId}${i}`} className="error-message" role={m === alert ? 'alert' : undefined}>{m}</p>)}
      {/* Busy, not disabled, while the save runs: a disabled button drops the focus (US-03 AC11); the claim refuses a second press. */}
      <button type="submit" className="md-add-save" aria-disabled={saving}>{taken ? 'Save correction' : 'Add'}</button>
    </form>
  );
}
