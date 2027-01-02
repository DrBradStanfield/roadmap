// Saved values use canonical SI. Drafts keep the text and unit typed.

import { dayOf } from '@roadmap/health-core/merge';
import { UPLOAD_LABS_LABEL } from '@roadmap/health-core/upload-text';
import { memo, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type MutableRefObject } from 'react';
import { type ApiMeasurement, BLOOD_TEST_METRICS, METRIC_TO_FIELD, METRIC_LABELS } from '@roadmap/health-core/mappings';
import type { Comparator } from '@roadmap/health-core/lab-limits';
import { type UnitSystem, type LpaUnit, type MetricType, toCanonicalValue } from '@roadmap/health-core/units';
import type { HealthInputs } from '@roadmap/health-core/types';
import { BT_TIMELINE_DRAFT_KEY } from '../lib/storage';
import { useMatrixDraft, type MatrixPrefill } from '../lib/useMatrixDraft';
import { useBloodDraftUnits, type FieldUnitToggle, type UnitSwitchSource } from '../lib/useBloodDraftUnits';
import { useSaveOnLeave } from '../lib/useSaveOnLeave';
import { usePrefillRef } from '../lib/usePrefillRef';
import { withClaim } from '../lib/sync-claim';
import { UPLOAD_INTENT } from '../lib/upload-loader';
import { matrixSaveLine } from '../lib/matrix-save-line';
import { slotOf, type CorrectFn, type Refused, type SaveTask } from '../lib/matrix-save';
import { cellFromSI, cellLabel, cellText } from '../lib/blood-test-cell';
import { BackfillCell, SAME_SLOT, cellName } from './MatrixInputCells';
export { SAME_SLOT } from './MatrixInputCells';
import { CommitTickButton } from './CommitTickButton';
import { DraftDateCell } from './DraftDateCell';
import { checkCellUnit, type UnitNotice } from './UnitCheck';
import { LpaChecks } from './LpaChecks';
import { LpaUnitControl } from './LpaUnitControl';
import type { MoveHeaders } from './MoveTestPanel';
import { UnitChip } from './UnitChip';
import { BatchDateCell, Sparkline, ValueCell, useLiveRegion, SAVE_FAILED, saveErrorText } from './MatrixSavedCells';
export { BatchDateCell, headerDay, useLiveRegion, SAVE_FAILED, SAVE_ERRORS, saveErrorText, ValueCell } from './MatrixSavedCells';

interface RowConfig {
  field: keyof HealthInputs;
  metric: MetricType;
  label: string;
}

const ROWS: RowConfig[] = BLOOD_TEST_METRICS
  .filter(m => m !== 'psa' && METRIC_TO_FIELD[m])
  .map(m => ({
    field: METRIC_TO_FIELD[m] as keyof HealthInputs,
    metric: m as MetricType,
    label: METRIC_LABELS[m] ?? m,
  }));

interface Batch {
  date: string; // ISO yyyy-mm-dd
  values: Partial<Record<MetricType, number>>;
  ids: Partial<Record<MetricType, string>>;
  comparators: Partial<Record<MetricType, Comparator>>;
}

// For duplicate dates and metrics, the last row in input order wins.
function groupByBatch(measurements: ApiMeasurement[]): Batch[] {
  const byDate = new Map<string, Batch>();
  for (const m of measurements) {
    const date = dayOf(m.recordedAt);
    let b = byDate.get(date);
    if (!b) {
      b = { date, values: {}, ids: {}, comparators: {} };
      byDate.set(date, b);
    }
    (b.values as Record<string, number>)[m.metricType] = m.value;
    (b.ids as Record<string, string>)[m.metricType] = m.id;
    const comparators = b.comparators as Record<string, Comparator>;
    if (m.comparator) comparators[m.metricType] = m.comparator;
    else delete comparators[m.metricType];
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export interface BloodTestTimelineProps {
  // Includes invalid text and drafts displaced by saved values.
  onHoldsText?: (holds: boolean) => void;
  bloodTestHistory: ApiMeasurement[]; // full history, blood-test metrics only
  unitSystem: UnitSystem;
  unitOverrides: Record<string, UnitSystem>;
  onToggleFieldUnit: FieldUnitToggle;
  /** Device unit as the page started, before the record's units apply. */
  startUnitOf?: (field: string) => UnitSystem;
  onUnitSwitch?: UnitSwitchSource;
  /** Resolves with refused slots; those cells stay in the draft for retry. */
  onSaveBatch: (tasks: SaveTask[]) => Promise<Refused>;
  // A failed correction must leave the editor open for retry.
  onCorrectValue?: CorrectFn;
  move?: MoveHeaders;
  isSaving: boolean; // any save running on any surface; the matrix waits for it
  onUploadClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  // Pass false until the record loads to avoid saving over partially loaded data.
  hasApiResponse?: boolean;
  flushRef?: MutableRefObject<(() => Promise<void>) | null>;
  prefillRef?: MutableRefObject<BloodTestPrefillFn | null>;
  /** False until the table first shows; only the New column is drawn. */
  drawSaved?: boolean;
  /** False while the Lp(a) check is asked elsewhere on the page. */
  asksLpa?: boolean;
}

/** `value` is in `fromUnit`; `date` null targets the draft column. Returns the filled cell key. */
export type BloodTestPrefillFn = MatrixPrefill;

export const BloodTestTimeline = memo(function BloodTestTimeline({
  bloodTestHistory, unitSystem, unitOverrides, onToggleFieldUnit, startUnitOf, onUnitSwitch,
  onSaveBatch, onCorrectValue, move, isSaving, onUploadClick,
  hasApiResponse, flushRef, prefillRef, onHoldsText, drawSaved = true, asksLpa = true,
}: BloodTestTimelineProps) {
  const batches = useMemo(() => groupByBatch(bloodTestHistory), [bloodTestHistory]);
  const onScreen = (date: string, metric: MetricType) => {
    const batch = batches.find(b => b.date === date);
    return !!batch && batch.values[metric] == null;
  };
  const rowsUnder = (day: string, metric: MetricType) => ({ [metric]: batches.find(b => b.date === day)?.ids[metric] ?? null });
  const {
    holdsText, draft, savable, backfills, type, prefill, setDate: setDraftDate, unitOf, lpaUnitOf, restamp, expected, clashes, taken, settle, refusal,
  } = useMatrixDraft<MetricType>(BT_TIMELINE_DRAFT_KEY, { onScreen, rowsUnder, legacyUnit: m => (m === 'lpa' ? undefined : startUnitOf?.(METRIC_TO_FIELD[m])) });
  useEffect(() => { onHoldsText?.(holdsText); }, [holdsText]);
  const [activeCell, setActiveCell] = useState<string | null>(null);
  const unmark = (cellId: string) => () => setActiveCell(prev => (prev === cellId ? null : prev));
  const [say, cellMessages] = useLiveRegion('bt-cell-messages');
  // The highlight can move while an editor stays open. LpaChecks must wait for all Lp(a) editors.
  const [lpaEditors, setLpaEditors] = useState(0);
  // A move must wait for open editors and typed text, including a draft dated onto that day.
  const typedDays = useMemo(() => {
    const days = Object.keys(backfills).filter(day => Object.values(backfills[day] ?? {}).some(Boolean));
    return Object.values(draft.values).some(Boolean) ? [...days, draft.date] : days;
  }, [backfills, draft]);
  const onHeld = move?.onHeld;
  useEffect(() => {
    if (!onHeld) return;
    for (const day of typedDays) onHeld(day, true);
    return () => { for (const day of typedDays) onHeld(day, false); };
  }, [typedDays, onHeld]);

  const { lpaUnit, pickLpaUnit, toggleUnit, fieldUnit, read } = useBloodDraftUnits({
    rows: ROWS, unitSystem, unitOverrides, onToggleFieldUnit, onUnitSwitch, unitOf, lpaUnitOf, restamp,
  });

  const { series, limits, showTrend } = useMemo(() => {
    const series: Partial<Record<MetricType, number[]>> = {};
    const limits: Partial<Record<MetricType, boolean[]>> = {};
    for (const r of ROWS) {
      const points: number[] = [];
      const limited: boolean[] = [];
      for (const b of batches) {
        const v = b.values[r.metric];
        if (v != null) {
          points.push(cellFromSI(r.metric, v, fieldUnit(r.field)));
          limited.push(!!b.comparators[r.metric]);
        }
      }
      series[r.metric] = points;
      limits[r.metric] = limited;
    }
    const showTrend = ROWS.some(r => (series[r.metric]?.length ?? 0) >= 2);
    return { series, limits, showTrend };
  }, [batches, unitSystem, unitOverrides, lpaUnit]);

  const columns = useMemo<Array<
    | { kind: 'batch'; date: string; values: Partial<Record<MetricType, number>>; ids: Partial<Record<MetricType, string>>; comparators: Partial<Record<MetricType, Comparator>> }
    | { kind: 'draft'; date: string; values: Partial<Record<MetricType, string>> }
  >>(
    () => [
      ...batches.map(b => ({ kind: 'batch' as const, date: b.date, values: b.values, ids: b.ids, comparators: b.comparators })),
      { kind: 'draft' as const, date: draft.date, values: draft.values },
    ],
    [batches, draft],
  );
  const drawn = drawSaved ? columns : columns.slice(-1);

  const parsed = new Map<string, ReturnType<typeof read>>();
  const cellsOf = (column: string | null, typedMap: Partial<Record<MetricType, string>>) =>
    ROWS.flatMap(({ metric, field }) => {
      const typed = typedMap[metric];
      if (!typed || (column !== null && !onScreen(column, metric))) return [];
      const cell = read(column, metric, field, typed);
      parsed.set(`${column ?? 'draft'}.${metric}`, cell);
      const date = column ?? draft.date;
      if (column === null && !savable[metric]) return [];
      const si = date === draft.date && clashes(metric) ? null : cell.si;
      const check = si !== null && cell.number !== undefined ? checkCellUnit(metric, cell.number, cell.unit) : null;
      return [{ column, date, metric, unit: cell.unit, si, check }];
    });
  const cells = [...Object.entries(backfills).flatMap(([date, typed]) => cellsOf(date, typed)), ...cellsOf(null, draft.values)];
  const ready = cells.filter(c => c.si !== null && !c.check);
  const line = matrixSaveLine(isSaving, ready.length > 0, cells.some(c => c.si === null),
    cells.some(c => refusal([c.column, c.metric])));

  const prefillCell: BloodTestPrefillFn = (metric, value, fromUnit, date, source, check) => {
    const row = ROWS.find(r => r.metric === metric);
    if (!row) return null;
    // Keep Lp(a) in its stated unit without pre-rounding into the display unit, which would shift the saved value.
    const stated = metric === 'lpa' ? cellLabel(metric, fromUnit) as LpaUnit : fieldUnit(row.field);
    // mg/L arrives rescaled to mg/dL, sometimes with floating-point noise.
    const typed = metric === 'lpa' ? String(Number(value.toPrecision(12))) : cellText(metric, toCanonicalValue(metric, value, fromUnit), stated);

    const column = prefill(metric, typed, stated, date, source, check);
    if (!column) return null;
    const cellId = `${column}.${metric}`;
    if (!check) setActiveCell(cellId);
    return cellId;
  };

  usePrefillRef(prefillCell, prefillRef);

  const claim = useRef(false); // Guards against double-save before isSaving updates.
  const save = (batch: typeof cells) => withClaim(claim, async () => {
    if (batch.length === 0 || isSaving || hasApiResponse === false) return;
    const refusedSlots = await onSaveBatch(batch.map(c => ({
      date: c.date, values: { [c.metric]: c.si! }, expected: expected([c.column, c.metric]), unit: c.unit,
    })));
    settle(batch.map(c => {
      const status = refusedSlots.get(slotOf(c.date, c.metric));
      return [c.column, [c.metric], status && saveErrorText(status)];
    }));
    if (refusedSlots.size === 0) setActiveCell(null);
  });

  const handleSave = () => save(ready);
  usePrefillRef(handleSave, flushRef);

  const checks = useRef<HTMLDivElement>(null);
  const gridId = useId();
  const notices = new Map<string, UnitNotice>();
  for (const cell of cells) {
    if (!cell.check) continue;
    const key = `${cell.column ?? 'draft'}.${cell.metric}`;
    const edit = () => document.getElementById(gridId + key)?.focus();
    notices.set(key, {
      target: checks, check: cell.check, say, edit,
      name: cellName(METRIC_LABELS[cell.metric] ?? cell.metric, cell.date, cell.column === null),
      disabled: isSaving || hasApiResponse === false,
      save: () => { edit(); void save([cell]); },
    });
  }
  const rootRef = useRef<HTMLDivElement>(null);
  // Hiding the page must never commit a matrix draft.
  useSaveOnLeave(rootRef, handleSave);
  const saveNow = () => { void handleSave(); };

  return (
    <div ref={rootRef} className="bt-timeline">
      <div className="bt-timeline-header">
        <h3 className="bt-timeline-title" tabIndex={-1}>Blood tests</h3>
        <div className="bt-timeline-actions">
          {onUploadClick && (
            <button type="button" className="btn-primary upload-lab-btn" {...UPLOAD_INTENT}
                    onClick={onUploadClick}>{UPLOAD_LABS_LABEL}</button>
          )}
          {line.kind === 'saving' && (
            <span className="bt-saving-indicator" aria-live="polite">Saving…</span>
          )}
          {line.kind === 'invalid' && (
            <span className="bt-save-error" aria-live="polite">Fix invalid values</span>
          )}
          {line.kind === 'refused' && (
            <span className="bt-save-error" aria-live="polite">{SAVE_FAILED}</span>
          )}
          {line.tick && (
            <CommitTickButton variant="matrix" ariaLabel="Save typed values" onClick={saveNow}/>
          )}
        </div>
      </div>
      <div className="bt-timeline-divider"/>

      <div className="bt-timeline-body">
        <div className="bt-timeline-scroll">
          {/* Rows need width: 100% rather than max-content, which breaks position: sticky on iOS WebKit. */}
          <div className="bt-timeline-scroll-inner" style={{ '--bt-col-count': columns.length } as React.CSSProperties}>
          <div className="bt-row bt-header-row">
            <div className="bt-cell-name bt-cell-header">Test</div>
            {drawn.map((c, i) => {
              if (c.kind === 'draft') {
                return <DraftDateCell key="draft" date={c.date} onChange={setDraftDate} label="New" ariaLabel="Choose draft batch date"/>;
              }
              const isPinnedRecent = i === columns.length - 2;
              return <BatchDateCell key={c.date} date={c.date} pinned={isPinnedRecent} move={move}/>;
            })}
            <div className="bt-row-filler"/>
            {showTrend && <div className="bt-cell-trend bt-cell-header">Trend</div>}
          </div>

          {ROWS.map((row, rowIdx) => {
            const display = fieldUnit(row.field);
            const unitId = `${gridId}unit${rowIdx}`;

            return (
              <div key={row.field} className={`bt-row${rowIdx === ROWS.length - 1 ? ' bt-row-last' : ''}`} data-metric={row.metric}>
                <div className="bt-cell-name">
                  <div className="bt-name-label">{row.label}</div>
                  {row.metric === 'lpa'
                    ? <LpaUnitControl id={unitId} unit={lpaUnit} onChange={pickLpaUnit}/>
                    : <UnitChip id={unitId} label={cellLabel(row.metric, display)} onToggle={() => toggleUnit(row.metric, row.field)}/>}
                </div>
                {drawn.map((c, colIdx) => {
                  if (c.kind === 'draft') {
                    const cellId = `draft.${row.metric}`;
                    const cell = parsed.get(cellId);
                    return (
                      <BackfillCell draft
                        key={cellId} id={gridId + cellId}
                        unitNotice={notices.get(cellId)}
                        metric={row.metric}
                        name={cellName(row.label, c.date, true)}
                        display={display}
                        value={cell?.value ?? ''}
                        validationResult={cell?.error ?? null}
                        error={cell?.error ?? (clashes(row.metric) || taken(row.metric) ? SAME_SLOT : refusal([null, row.metric]))}
                        active={activeCell === cellId}
                        onFocus={() => setActiveCell(cellId)}
                        onBlur={unmark(cellId)}
                        onEnter={saveNow}
                        onChange={v => type([null, row.metric], v, display)}
                      />
                    );
                  }
                  const v = c.values[row.metric];
                  if (v == null) {
                    const cellId = `${c.date}.${row.metric}`;
                    const cell = parsed.get(cellId);
                    return (
                      <BackfillCell
                        key={cellId} id={gridId + cellId}
                        unitNotice={notices.get(cellId)}
                        metric={row.metric}
                        name={cellName(row.label, c.date)}
                        display={display}
                        value={cell?.value ?? ''}
                        validationResult={cell?.error ?? null}
                        error={cell?.error ?? (c.date === draft.date && clashes(row.metric) ? SAME_SLOT : refusal([c.date, row.metric]))}
                        active={activeCell === cellId}
                        onFocus={() => setActiveCell(cellId)}
                        onBlur={unmark(cellId)}
                        onEnter={saveNow}
                        onChange={v => type([c.date, row.metric], v, display)}
                      />
                    );
                  }
                  const comparator = c.comparators[row.metric];
                  const isPinned = colIdx === columns.length - 2;
                  const cellId = `${c.date}.${row.metric}`;
                  return (
                    <ValueCell
                      cellId={gridId + cellId}
                      unitChecks={checks}
                      key={cellId}
                      metric={row.metric}
                      name={cellName(row.label, c.date)}
                      unitId={unitId}
                      display={display}
                      value={v}
                      comparator={comparator}
                      rowId={c.ids[row.metric]}
                      pinned={isPinned}
                      onActivate={() => {
                        setActiveCell(cellId);
                        onHeld?.(c.date, true);
                        if (row.metric === 'lpa') setLpaEditors(n => n + 1);
                      }}
                      onDeactivate={() => {
                        unmark(cellId)();
                        onHeld?.(c.date, false);
                        if (row.metric === 'lpa') setLpaEditors(n => n - 1);
                      }}
                      onCorrect={onCorrectValue}
                      say={say}
                    />
                  );
                })}
                <div className="bt-row-filler"/>
                {showTrend && (
                  <div className="bt-cell-trend">
                    <Sparkline points={series[row.metric]!} limits={limits[row.metric]}/>
                  </div>
                )}
              </div>
            );
          })}
          </div>
        </div>
      </div>
      <div ref={checks}/>
      {cellMessages}
      {asksLpa && onCorrectValue && <LpaChecks rows={bloodTestHistory} unitSystem={unitSystem} onCorrect={onCorrectValue} waiting={lpaEditors > 0}/>}
    </div>
  );
});
