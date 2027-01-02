import type { FileMedication } from '@roadmap/health-core/roadmap-file';
import { RemoveValue } from './RemoveValue';
import { medicationAnnotations, medicationChanges } from '@roadmap/health-core/medication-annotations';
import { chartState, valueReadings } from '@roadmap/health-core/chart-state';
import { Suspense, useEffect, useId, useMemo, useReducer, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { type ApiMeasurement, BLOOD_PRESSURE_LABEL, METRIC_LABELS, METRIC_TO_FIELD } from '@roadmap/health-core/mappings';
import { otherUnitOffer } from '@roadmap/health-core/cell-input';
import type { FieldUnitToggle } from '../lib/useBloodDraftUnits';
import { cellDecimalPlaces, cellFromSI, cellLabel, cellText, cellToSI } from '@roadmap/health-core/cell-unit';
import type { MetricType } from '@roadmap/health-core/units';
import { type StatTile } from '@roadmap/health-core/stat-tiles';
import { isOwnUnit } from '@roadmap/health-core/own-unit';
import { sameAsTyped, typedText } from '@roadmap/health-core/typed-number';
import { localDay } from '@roadmap/health-core/merge';
import { groupLabValues, savedLabText } from '@roadmap/health-core/lab-series';
import { limitText } from '@roadmap/health-core/lab-limits';
import { printedRange } from '@roadmap/health-core/printed-range';
import { creatinineLinkShows } from '@roadmap/health-core/egfr-links';
import { LAB_EGFR, type ValueSubject } from '@roadmap/health-core/plan-rows';
import { mayStillFit, readTypedValue, refuseTypedPast, sameAsSaved, savedCellText, validateTypedValue } from '../lib/blood-test-cell';
import { activeRowIndex, slotOf, type CorrectFn, type Refused, type SaveTask } from '../lib/matrix-save';
import type { DayReading } from '@roadmap/health-core/day-readings';
import { chartTimestamp, formatShortDate } from '../lib/constants';
import { getShownErase } from '../lib/roadmap-data';
import { withClaim } from '../lib/sync-claim';
import { focusDropped } from '../lib/dropped-focus';
import { ADD_READY, transition } from '../lib/value-add-machine';
import { draftDay, draftOn, transition as draftTransition, typedInOther, type DraftEvent, type ValueEntryDraft } from '@roadmap/health-core/value-entry-draft';
import { ErrorBoundary } from './ErrorBoundary';
import { scrollToTop } from '../lib/reveal';
import { useIsMobile } from '../lib/useIsMobile';
import { useBpPair } from '../lib/useBpPair';
import { buildColumns, pressureCell } from '../lib/vitals-columns';
import { bpPairForSave } from '../lib/vitals-cells';
import { useRangeWait } from '../lib/useRangeWait';
import { checkCellUnit, UnitCheck } from './UnitCheck';
import { ValueCell, useLiveRegion } from './MatrixSavedCells';
import { AddLabTest } from './AddLabTest';
import { aboutPage, guideLink } from '@roadmap/health-core/library/links';
import { ReadingLink } from './library/ReadingLink';
import { MetricRows, type RowModel, isLabEgfr, libraryMetric, pressureText, tintOf, type RowContext } from './MyDataRows';
import { subjectKey } from '../lib/my-data-rows';
import { PlanTile } from './PlanCards';
import { historyLazy } from './history-chunk';
import type { ApiLabValue } from '../lib/api-types';

const timeSeriesChart = historyLazy('TimeSeriesChart');
const mixedUnitsNote = historyLazy('MixedUnitsNote');

interface ValuePageProps {
  subject: ValueSubject;
  medicationHistory?: FileMedication[];
  history: ApiMeasurement[];
  labValues: ApiLabValue[];
  ctx: RowContext;
  tiles: StatTile[];
  egfrPage?: { page: string; row: RowModel };
  testDates?: Record<string, string>;
  tilePages?: Record<string, string[]>;
  onSave: (tasks: SaveTask[], erase?: string) => Promise<Refused>;
  onCorrect?: CorrectFn;
  onLabAdded?: () => void;
  onClose: () => void;
  onOpen: (subject: ValueSubject) => void;
  dirtyRef: MutableRefObject<boolean>;
  onToggleFieldUnit?: FieldUnitToggle;
  onWeightAnswered?: () => void;
  lpaCheck?: (waiting: boolean) => ReactNode;
}

export function ValuePage({ subject, testDates, history, medicationHistory, labValues, ctx, tiles, tilePages = {}, egfrPage, onSave, onCorrect, onLabAdded, onClose, onOpen, dirtyRef, onToggleFieldUnit, onWeightAnswered, lpaCheck }: ValuePageProps) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const pageRef = useRef<HTMLElement>(null);
  useEffect(() => {
    scrollToTop(pageRef.current);
    titleRef.current?.focus({ preventScroll: true });
  }, []);
  const [say, messages] = useLiveRegion('md-page-messages', '');
  const [ask, questions] = useLiveRegion('bt-cell-messages');

  const series = useMemo(() => groupLabValues(labValues).flatMap(g => g.series), [labValues]);
  const lab = subject.kind === 'lab' ? series.find(s => s.seriesKey === subject.seriesKey) : undefined;
  const metric = subject.kind === 'core' ? subject.metric : null;
  const unit = metric ? ctx.unitOf(metric) : 'si';
  const key = libraryMetric(subject);
  const pageKey = subjectKey(subject);
  const pageTiles = (tilePages[pageKey] ?? []).flatMap(key => tiles.filter(t => t.key === key));
  const labEgfrHeld = series.some(s => s.seriesKey === LAB_EGFR);
  const latestLab = lab && labValues.find(v => v.id === lab.points[lab.points.length - 1].id);
  const preset = lab && latestLab && { metricName: latestLab.metricName, unit: lab.unit, label: lab.label };
  const [openedLab] = useState(preset);
  const labForm = preset ?? openedLab;
  const label = subject.kind === 'bp' ? BLOOD_PRESSURE_LABEL : metric ? METRIC_LABELS[metric] ?? metric : labForm?.label ?? '';
  const range = latestLab && printedRange(latestLab.referenceLow ?? null, latestLab.referenceHigh ?? null);

  const annotations = useMemo(() => metric && medicationHistory?.length
    ? medicationAnnotations(medicationChanges(medicationHistory))[metric] : undefined,
    [metric, medicationHistory, medicationHistory?.length]);
  const readings = valueReadings(subject.kind === 'lab' ? lab : history, key);

  const charts = useMemo(() => {
    // Chart points run oldest first in display units. Each pressure half has its own limit.
    const series = (rows: DayReading[], y: (r: DayReading) => number, limit?: (r: DayReading) => string) => [...rows].reverse()
      .map(r => ({ x: chartTimestamp(r.day), y: y(r), ...(r.comparator && limit ? { limit: limit(r) } : {}) }));
    const half = (r: DayReading) => limitText(r.value, 0, r.comparator!);
    if (subject.kind === 'bp') return [
      { title: 'Systolic', data: series(readings, r => r.value, half), unit: 'mmHg', color: tintOf('blood_pressure') },
      { title: 'Diastolic', data: series(readings.map(r => ({ day: r.day, ...r.dia! })), r => r.value, half), unit: 'mmHg', color: tintOf('diastolic_bp') },
    ];
    if (metric) return [{ title: label, data: series(readings, r => cellFromSI(metric, r.value, unit), r => savedCellText(metric, r.value, unit, r.comparator)), unit: cellLabel(metric, unit), color: tintOf(metric) }];
    return lab && !lab.mixedUnits ? [{ title: label, data: series(readings, r => r.value, r => savedLabText(r.value, r.comparator)), unit: lab.unit, color: tintOf(null) }] : [];
  }, [history, labValues, subject, unit]);
  // Created per mount so a failed chunk load retries on the next opening.
  const [TimeSeriesChart] = useState(timeSeriesChart);
  const [MixedUnitsNote] = useState(mixedUnitsNote);

  const [editors, setEditors] = useState(0);
  const [draft, sendDraft] = useReducer(draftTransition, localDay(new Date()), draftOn);
  // Allow focus to scroll back to the corrected row. Leave focus alone if the user moved on.
  const correctButtons = useRef(new Map<string, HTMLButtonElement>());
  const corrected = (day: string, focusInForm: boolean) => {
    if (draft.opened && focusInForm) (correctButtons.current.get(day) ?? titleRef.current)?.focus();
  };

  // Key lab rows by recordedAt (when unique) so a correction's replacement row keeps focus.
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
  const chart = chartState(readings, key, lab?.mixedUnits);
  const historyRows = subject.kind === 'bp'
    ? [...readings, ...buildColumns([...activeRowIndex(history).values()]).map(pressureCell).filter(r => r.ids.length === 1)]
      .sort((a, b) => b.day.localeCompare(a.day))
    : readings;
  const latest = readings[0];
  const shownText = (r: DayReading) => subject.kind === 'bp' ? pressureText(r)
    : metric ? savedCellText(metric, r.value, unit, r.comparator) : savedLabText(r.value, r.comparator);
  const unitsHome = useIsMobile() ? 'Account' : 'Settings';

  return (
    <section className="md-page" aria-labelledby={titleId} ref={pageRef}>
      <button type="button" className="md-back" onClick={onClose}>‹ Back</button>
      <h3 data-initial-focus id={titleId} ref={titleRef} tabIndex={-1} className="health-section-title md-page-title">{label}</h3>
      {metric && testDates?.[metric] && <p className="md-page-hint">{testDates[metric]}</p>}
      {latest && (
        <p className="md-page-latest">
          <span className="md-page-latest-value">{shownText(latest)}</span> <span className="md-page-latest-unit">{shownUnit(latest)}</span>
          <span className="md-page-latest-day">{formatShortDate(latest.day)}</span>
        </p>
      )}
      {metric === 'lpa' && lpaCheck?.(editors > 0)}
      {range && <p className="md-page-range">{range.full}</p>}
      {egfrPage?.page === pageKey && <MetricRows rows={[egfrPage.row]}/>}
      {pageTiles.length > 0 && <div className="stats-grid md-page-tiles">{pageTiles.map(tile => <PlanTile key={tile.key} tile={tile}/>)}</div>}
      {pageKey === 'creatinine' && labEgfrHeld && (
        <button type="button" className="md-foot-btn md-page-link" onClick={() => onOpen({ kind: 'lab', seriesKey: LAB_EGFR })}>Lab eGFR results</button>
      )}
      {isLabEgfr(subject) && creatinineLinkShows([...activeRowIndex(history).values()]) && (
        <button type="button" className="md-foot-btn md-page-link" onClick={() => onOpen({ kind: 'core', metric: 'creatinine' })}>Creatinine</button>
      )}

      {chart.kind === 'single' && <p className="md-page-empty">{chart.line}</p>}
      {(lab?.mixedUnits || chart.kind === 'chart' || (chart.kind === 'single' && !!annotations?.length)) && (
        <ErrorBoundary feature="value_page_chart" fallback={
          <p className="md-page-empty">The chart could not load. Check your connection, then reload the page to see it.</p>
        }>
          <Suspense fallback={<p className="history-loading">Loading chart…</p>}>
            {lab?.mixedUnits && <MixedUnitsNote label={label} units={[...new Set(lab.points.map(p => p.unit))]}/>}
            {charts.map(c => <TimeSeriesChart key={c.title} title={c.title} showTitle={c.title !== label} data={c.data}
              annotations={annotations} single={chart.kind === 'single'} maxDecimals={metric ? cellDecimalPlaces(metric, unit) : undefined} unit={c.unit} color={c.color}/>)}
          </Suspense>
        </ErrorBoundary>
      )}

      <h4 className="md-page-subtitle">Add a value</h4>
      {subject.kind === 'lab'
        ? labForm && <AddLabTest onAdded={onLabAdded ?? (() => {})} labValues={labValues} coreValues={history} onCorrect={onCorrect}
                                   preset={labForm} dirtyRef={dirtyRef}/>
        : <AddValue onToggleFieldUnit={onToggleFieldUnit} key={draft.form} metric={metric} history={history} unit={unit} draft={draft} send={sendDraft}
                    onSave={onSave} say={say} ask={ask} onDone={corrected} dirtyRef={dirtyRef} onWeightAnswered={onWeightAnswered}/>}

      <h4 className="md-page-subtitle">History</h4>
      {subject.kind === 'bp' && <span id={`${titleId}correct`} hidden>Correct the reading of</span>}
      {historyRows.length === 0 ? <p className="md-page-empty">No values yet.</p> : (
        <ul className="md-history">
          {historyRows.map((r, i) => 'ids' in r ? (
            <li key={r.day} className="md-history-row">
              <span id={`${titleId}day${i}`} className="md-history-day">{formatShortDate(r.day)}</span>
              <span className="md-history-value">{r.text} mmHg</span>
              {onCorrect && <RemoveValue dayId={`${titleId}day${i}`} ids={r.ids} label={label} day={r.day} value={r.text + ' mmHg'}/>}
            </li>
          ) : (
            <li key={subject.kind === 'lab' ? labKey(r.id) : r.day} className="md-history-row">
              <span id={`${titleId}day${i}`} className="md-history-day">{formatShortDate(r.day)}</span>
              {subject.kind === 'bp' ? (
                <span className="md-history-bp">
                  <span className="md-history-value">{pressureText(r)} mmHg</span>
                  <button type="button" className="md-history-correct" onClick={() => sendDraft({ type: 'opened', reading: r, rows: dayRows(history, PAIR, r.day), erase: getShownErase() })}
                          ref={el => { if (el) correctButtons.current.set(r.day, el); else correctButtons.current.delete(r.day); }}
                          aria-labelledby={`${titleId}correct ${titleId}day${i}`}>Correct</button>
                </span>
              ) : metric ? (
                <ValueCell historyRow metric={metric} display={unit} unit={cellLabel(metric, unit)} value={r.value} comparator={r.comparator} rowId={r.id} pinned={false} onCorrect={onCorrect} say={say} ask={ask}
                           onActivate={() => setEditors(n => n + 1)} onDeactivate={() => setEditors(n => n - 1)} labelledBy={`${titleId} ${titleId}day${i}`}/>
              ) : (
                <ValueCell historyRow value={r.value} comparator={r.comparator} unit={unitOfPoint(r.id)} isOwnUnit={written => isOwnUnit(lab?.seriesKey ?? '', labPoints.get(r.id)?.unit ?? '', written)}
                           labelledBy={`${titleId} ${titleId}day${i}`} rowId={r.id} pinned={false} onCorrect={onCorrect} say={say} ask={ask}/>
              )}
              {onCorrect && <RemoveValue dayId={`${titleId}day${i}`} ids={r.dia ? [r.id, r.dia.id] : [r.id]} label={label} day={r.day}
                value={[shownText(r), shownUnit(r)].filter(Boolean).join(' ')}/>}
            </li>
          ))}
        </ul>
      )}
      {subject.kind !== 'lab' && <p className="md-page-hint">To change units, use {unitsHome} or All results as a table.</p>}
      <ReadingLink link={aboutPage(key)}/>
      <ReadingLink link={guideLink('value', key)}/>
      {messages}
      {questions}
    </section>
  );
}

const PAIR = ['systolic_bp', 'diastolic_bp'] as const;
const dayRows = (history: ApiMeasurement[], metrics: readonly MetricType[], day: string) => {
  const index = activeRowIndex(history);
  return metrics.map(m => index.get(slotOf(day, m)) ?? null);
};

function AddValue({ metric, history, unit, draft, send: sendDraft, onSave, say, ask, onDone, dirtyRef, onToggleFieldUnit, onWeightAnswered }: {
  metric: MetricType | null; history: ApiMeasurement[]; unit: ReturnType<RowContext['unitOf']>;
  draft: ValueEntryDraft; send: (event: DraftEvent) => void;
  onSave: (tasks: SaveTask[], erase?: string) => Promise<Refused>; say: (message: string) => () => void; ask: (question: string) => () => void;
  // focusInForm includes focus dropped by a form control.
  onDone: (day: string, focusInForm: boolean) => void;
  dirtyRef: MutableRefObject<boolean>;
  onToggleFieldUnit?: FieldUnitToggle;
  onWeightAnswered?: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const today = localDay(new Date());
  const { entry } = draft;
  const date = draftDay(entry);
  // Null means untouched. Keep that half of the day's saved pressure pair.
  const [typedSys, typedDia] = entry.phase === 'typed' ? [entry.text, entry.dia] : [null, null];
  const [form, send] = useReducer(transition, ADD_READY);
  const claim = useRef(false); // guards against double submit in the same render
  const firstRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (draft.opened) firstRef.current?.focus(); }, []);

  const metrics = metric ? [metric] : PAIR;
  const rowsOn = (day: string) => dayRows(history, metrics, day);
  // Freeze rows and erase when picking a day or typing. Never overwrite another device's later change.
  const seen = entry.phase === 'blank' ? null : entry.seen;
  const held = seen ? seen.rows : rowsOn(date);
  // Read updated rows after the re-render from a 'changed' refusal, not during the submit.
  const [refusals, countRefusal] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { if (refusals) sendDraft({ type: 'refused', form: draft.form, rows: rowsOn(date), erase: getShownErase() }); }, [refusals]);
  const saved = !metric && held[0] && held[1] ? held.map((r, i) => typedText(metrics[i], r!.value)) : ['', ''];
  const [text, dia] = [typedSys ?? saved[0], typedDia ?? saved[1]];
  const validation = metric ? validateTypedValue(metric, text, unit) : null;
  const check = metric && validation?.number !== undefined && !validation.error && !typedInOther(entry, unit)
    ? checkCellUnit(metric, validation.number, unit) : null;
  const questionId = useId();
  const rangeWait = useRangeWait(check?.question);
  const errorId = useId();
  const typed = (box: 'text' | 'dia', value: string) => {
    if (metric) {
      const { range } = validateTypedValue(metric, value, unit);
      rangeWait.typed('value', value, mayStillFit(value, range.min, range.max));
    }
    sendDraft({ type: 'typed', box, value, rows: rowsOn(date), erase: getShownErase(), unit });
    send({ type: 'edited' });
  };
  useEffect(() => {
    // Clear typing after a unit change so the same number cannot be saved in another unit.
    if (!typedInOther(entry, unit)) return;
    sendDraft({ type: 'unitChanged', unit });
    send({ type: 'unitChanged' });
  }, [unit]);
  // Flag unsaved typing so leaving can ask first.
  dirtyRef.current = metric ? text !== '' : (text !== '' || dia !== '') && (text !== saved[0] || dia !== saved[1]);
  useEffect(() => () => { dirtyRef.current = false; }, []);
  const taken = held.some(Boolean);
  const takenText = !taken ? '' : metric ? `${savedCellText(metric, held[0]!.value, unit, held[0]!.comparator)} ${cellLabel(metric, unit)}`
    : held[0] && held[1] ? `${Math.round(held[0].value)}/${Math.round(held[1].value)} mmHg` : 'part of a reading';

  const pair = useBpPair({
    sys: metric ? '' : text, dia: metric ? '' : dia, onEnter: 'submit',
    onSysChange: value => typed('text', value), onDiaChange: value => typed('dia', value),
  });
  const settle = metric ? rangeWait.settle : pair.settle;
  const parse = (): Record<string, number> | string => {
    if (!date || date > today) return 'Choose a day up to today.';
    if (metric) {
      const fault = text === '' ? 'Enter a value' : validation?.error;
      return fault ?? { [metric]: cellToSI(metric, readTypedValue(metric, text, unit)!, unit) };
    }
    return bpPairForSave(text, dia);
  };

  const add = (confirmedText?: string) => withClaim(claim, async () => {
    settle();
    const values = parse();
    if (typeof values === 'string') { send({ type: 'faulted', message: values }); return; }
    if (check && confirmedText !== text) return;
    send({ type: 'sent' });
    let unchanged: boolean;
    let refused: Refused;
    try {
      // One active value per metric and day. Correct a pressure pair together.
      const expected = Object.fromEntries(metrics.map((m, i) => [m, held[i]?.id ?? null]));
      unchanged = held.every((row, i) => {
        if (!row) return false;
        const m = metrics[i];
        return metric ? sameAsSaved(readTypedValue(m, text, unit)!, cellText(m, row.value, unit), values[m], row.value)
          : sameAsTyped(m, row.value, values[m]);
      });
      // Answer before saving weight so a refused save's re-read can clear the answer.
      if (metric === 'weight') onWeightAnswered?.();
      refused = await onSave([{ date, values, expected, unit }], seen?.erase ?? getShownErase());
    } catch (e) {
      send({ type: 'threw' });
      throw e;
    }
    const [why] = refused.values();
    send({ type: 'settled', why: why ?? null });
    if (why) {
      if (why === 'changed') countRefusal();
      return;
    }
    say(unchanged ? 'No change.' : taken ? 'Corrected.' : 'Added.');
    const focused = document.activeElement;
    const focusInForm = !!formRef.current && (formRef.current.contains(focused) || focusDropped(formRef.current));
    sendDraft({ type: 'saved', form: draft.form, today });
    onDone(date, focusInForm);
  });

  // Read-only keeps focus and the keyboard. Clearing on success must never wipe later typing.
  const saving = form.kind === 'saving';
  const waits = rangeWait.waits('value', text);
  const valueError = waits ? null : validation?.error;
  const notice = !saving && !waits && check;
  const offer = metric && valueError && onToggleFieldUnit ? otherUnitOffer(metric, text, unit) : null;
  const changeUnit = () => {
    if (!metric || !offer || !onToggleFieldUnit) return;
    const { to } = onToggleFieldUnit(METRIC_TO_FIELD[metric]);
    if (to === offer.unit) {
      sendDraft({ type: 'unitConfirmed', unit: to });
      send({ type: 'edited' });
      firstRef.current?.focus();
    }
  };
  const { sysError, diaError } = pair;
  const alert = form.kind === 'ready' ? form.message : null;
  const lines = [...new Set([alert, valueError, sysError, diaError].filter((m): m is string => !!m))];
  const box = (error: string | null | undefined) => ({
    'aria-invalid': !!error || !!notice,
    'aria-describedby': error ? `${errorId}${lines.indexOf(error)}` : notice ? questionId : undefined,
    onBlur: settle,
  });
  return (
    <form ref={formRef} className="md-add" noValidate onSubmit={e => { e.preventDefault(); void add(); }}>
      <label className="md-add-field">
        <span>Date</span>
        <input type="date" value={date} max={today} readOnly={saving} onChange={e => {
          // Never pair a typed pressure with another day's untouched half.
          sendDraft({ type: 'dayPicked', day: e.target.value, rows: rowsOn(e.target.value), erase: getShownErase() });
          send({ type: 'edited' });
        }}/>
      </label>
      {metric ? (
        <label className="md-add-field">
          <span>Value</span>
          <span className="md-add-input">
            <input ref={firstRef} type="text" inputMode="decimal" value={text} readOnly={saving} onBeforeInput={refuseTypedPast('value')} onChange={e => typed('text', e.target.value)} {...box(valueError)}/>
            <span className="md-add-unit">{cellLabel(metric, unit)}</span>
          </span>
        </label>
      ) : (
        <div className="md-add-input md-add-pair">
          <label className="md-add-field">Systolic
            <input ref={firstRef} type="text" inputMode="numeric" aria-label="Systolic (top number)" value={text} readOnly={saving} onKeyDown={pair.onKey} onBeforeInput={pair.onBeforeInput}
                   {...box(sysError)} onChange={e => pair.handleSysChange(e.target.value)}/>
          </label>
          <span aria-hidden="true">/</span>
          <label className="md-add-field">Diastolic
            <input ref={pair.diaRef} type="text" inputMode="numeric" aria-label="Diastolic (bottom number)" value={dia} readOnly={saving} onKeyDown={pair.onKey} onBeforeInput={pair.onBeforeInput}
                   onChange={e => pair.handleDiaChange(e.target.value)} {...box(diaError)}/>
          </label>
          <span className="md-add-unit">mmHg</span>
        </div>
      )}
      {taken && <p className="md-add-note">This day has {takenText} already. Saving corrects it.</p>}
      {/* Keyed by role so promoting an inline error to role="alert" re-announces it. */}
      {lines.map((m, i) => <p key={`${m === alert}${m}`} id={`${errorId}${i}`} className="error-message" role={m === alert ? 'alert' : undefined}>{m}</p>)}
      {metric && notice && <UnitCheck check={notice} name={METRIC_LABELS[metric] ?? metric} questionId={questionId} say={ask}
        save={() => void add(text)} edit={() => firstRef.current?.focus()}/>}
      {offer && <div className="md-unit-offer">
        <span>{offer.question}</span>
        <button type="button" className="md-history-correct" data-unit-control onClick={changeUnit}>{offer.action}</button>
      </div>}
      <button type="submit" className="md-add-save" aria-disabled={saving}>{taken ? 'Save correction' : 'Add'}</button>
    </form>
  );
}
