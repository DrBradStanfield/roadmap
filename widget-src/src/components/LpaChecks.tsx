
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { type UnitSystem, UNIT_DEFS } from '@roadmap/health-core/units';
import { reportedToCanonical } from '@roadmap/health-core/units-reported';
import { healthInputSchema } from '@roadmap/health-core/validation';
import { formatShortDate } from '../lib/constants';
import type { CorrectFn } from '../lib/matrix-save';
import { LPA_CHECK_COOL_MS, LPA_CHECK_START, transition, type LpaCheckState } from '../lib/lpa-check-machine';
import { keepLpaAsIs, lpaRowsToCheck, useLpaKept, type LpaCheck } from '../lib/lpa-unit';
import { getShownErase } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { useLiveRegion } from './MatrixSavedCells';

type ReportUnit = 'mg/dL' | 'nmol/L' | 'mg/L';
const LPA_MAX = UNIT_DEFS.lpa.validationRange.si.max;

function LpaChecks({ rows, unitSystem, onCorrect, waiting }: {
  rows: ApiMeasurement[]; unitSystem: UnitSystem; onCorrect: CorrectFn; waiting: boolean;
}) {
  const [answering, setAnswering] = useState<LpaCheckState>(LPA_CHECK_START);
  const { results } = answering;
  useEffect(() => {
    if (answering.phase !== 'cooling') return;
    const timer = window.setTimeout(() => setAnswering(transition(answering, { type: 'cooled' })), LPA_CHECK_COOL_MS);
    // The page moves up as the notice goes: a double click must not press what took its place.
    const second = (e: MouseEvent) => { if (e.detail > 1) { e.preventDefault(); e.stopPropagation(); } };
    for (const type of ['mousedown', 'click'] as const) window.addEventListener(type, second, true);
    return () => {
      window.clearTimeout(timer);
      for (const type of ['mousedown', 'click'] as const) window.removeEventListener(type, second, true);
    };
  }, [answering]);
  // Keep the live region mounted after the last notice so the answer is heard.
  const [say, status] = useLiveRegion('lpa-check-status');
  const place = useRef<Element | null>(null);
  const keptAnswers = useLpaKept();
  const checks = useMemo(
    () => lpaRowsToCheck(rows, unitSystem).filter(check => results.get(check.row.id) !== 'answered'),
    [rows, unitSystem, results, keptAnswers]);

  useLayoutEffect(() => {
    if (answering.phase !== 'cooling') return;
    const { outcome } = answering;
    const root = place.current!;
    const notice = Array.from(root.querySelectorAll<HTMLElement>('.lpa-check'))
      .find(n => outcome.focus !== undefined && n.dataset.rowId === outcome.focus);
    const cells = root.querySelectorAll<HTMLElement>('[data-metric="lpa"] .bt-cell-clickable');
    const said = root.querySelector<HTMLElement>('.lpa-check-status');
    const fallback = outcome.kind === 'changed' ? said
      : cells[cells.length - 1] ?? root.querySelector<HTMLElement>('.bt-timeline-title') ?? said;
    (notice ?? fallback)?.focus();
  }, [answering]);

  // Round to 12 significant digits to remove float noise in nmol/L.
  const nmolOf = (typed: number, unit: ReportUnit) => Number(reportedToCanonical('lpa', typed, unit)!.valueSI.toPrecision(12));
  const saves = (typed: number, unit: ReportUnit) => unit === 'mg/dL' ? Math.min(nmolOf(typed, unit), LPA_MAX) : nmolOf(typed, unit);

  const answer = async (event: React.MouseEvent, { row, typed }: LpaCheck, index: number, unit: ReportUnit | 'keep') => {
    if (event.detail > 1) return;
    if (answering.phase !== 'idle' || waiting) return;
    place.current = event.currentTarget.closest('.bt-timeline, .md-page, .mh-topic');
    // Take the next row at the click. A re-read can reorder the notices.
    const answerData = { rowId: row.id, nextId: checks[index + 1]?.row.id, day: formatShortDate(row.recordedAt) };
    const kept = unit === 'keep' || saves(typed, unit) === Number(row.value.toPrecision(12));
    let next: LpaCheckState;
    if (kept) {
      keepLpaAsIs(row.id);
      next = transition(answering, { type: 'kept', ...answerData });
    } else {
      const saving = transition(answering, { type: 'correcting', rowId: row.id });
      setAnswering(saving);
      // A throw must never leave a check stuck saving.
      const status = await onCorrect(row.id, saves(typed, unit), getShownErase()).catch(() => 'error' as const);
      next = transition(saving, { type: 'settled', ...answerData, status });
    }
    setAnswering(next);
    if (next.phase !== 'cooling' || next.outcome.kind === 'refused') return;
    say(next.outcome.announcement);
    if (next.outcome.kind === 'changed') return;
    trackProductEvent('lpa_check_answered', { answer: kept ? 'keep' : unit }); // The label, never a value.
  };

  const notices = checks.map((check, index) => {
    const result = results.get(check.row.id);
    const offered = (['mg/dL', 'nmol/L', 'mg/L'] as const)
      .filter(unit => healthInputSchema.shape.lpa.safeParse(saves(check.typed, unit)).success);
    const over = nmolOf(check.typed, 'mg/dL') > LPA_MAX;
    const label = (unit: ReportUnit) => `My report says ${check.typed} ${unit}` + (unit === 'nmol/L' ? ''
      : unit === 'mg/dL' && over ? ` (saves ${LPA_MAX} nmol/L, the highest value this tool records)`
        : ` (saves ${saves(check.typed, unit)} nmol/L)`);
    return (
    <div key={check.row.id} className="screening-notice lpa-check" data-row-id={check.row.id} tabIndex={-1}>
      <p>
        {`Please check this Lp(a) result from ${formatShortDate(check.row.recordedAt)}. It is saved as`
          + ` ${check.row.value.toFixed(0)} nmol/L. Between 6 September and 13 October this box was labelled mg/L,`
          + ' so a number copied from a lab report may have been saved wrongly. What does your lab report say?'}
      </p>
      <div className="alr-add-actions">
        {offered.map(unit => (
          <button key={unit} type="button" className="alr-add-cancel" disabled={answering.phase !== 'idle' || waiting}
            onClick={e => void answer(e, check, index, unit)}>{label(unit)}</button>
        ))}
        <button type="button" className="alr-add-cancel" disabled={answering.phase !== 'idle' || waiting}
          onClick={e => void answer(e, check, index, 'keep')}>Neither of these (keep as saved)</button>
        {waiting && <span className="lpa-check-wait">Finish editing the Lp(a) value first.</span>}
      </div>
      {over && <p className="lpa-check-note">This tool records Lp(a) up to 300 mg/dL (750 nmol/L).
        If your report shows a higher number, that result is very high: please discuss it with your doctor.</p>}
      <p className="lpa-check-note">You can also correct any value by clicking it in the table.</p>
      {/* Use a p, never a div. The storefront theme hides an empty div (div:empty). */}
      <p className="alr-add-notice lpa-check-note" aria-live="polite">{(result && result !== 'answered' && result.refusal) || '\u00a0'}</p>
    </div>
    );
  });
  if (checks.length > 0 && answering.phase === 'unasked') setAnswering(transition(answering, { type: 'shown' }));
  return <>{notices}{answering.phase !== 'unasked' && status}</>;
}

export { LpaChecks };
