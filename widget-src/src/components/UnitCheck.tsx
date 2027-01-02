import { createPortal } from 'react-dom';
import { useEffect, useId, useReducer, type RefObject } from 'react';
import { unitSwapQuestion } from '@roadmap/health-core/units-reported';
import type { MetricType } from '@roadmap/health-core/units';
import { cellLabel, type CellUnit } from '../lib/blood-test-cell';

export function checkCellUnit(metric: MetricType, value: number, display: CellUnit) {
  const unit = cellLabel(metric, display);
  const question = unitSwapQuestion(metric, value, unit);
  return question ? { question, stated: `${value} ${unit}` } : null;
}

export interface UnitNotice {
  target?: RefObject<HTMLDivElement | null>;
  say?: (message: string) => () => void;
  check: { question: string; stated: string };
  name?: string;
  disabled?: boolean;
  save: () => void;
  edit: () => void;
}

export function UnitCheck({ check, name, disabled, save, edit, say, target, questionId }: UnitNotice & { questionId: string }) {
  const id = useId();
  useEffect(() => say?.(check.question), [say, check.question]);
  // A restored draft can ask on the first render, before the target is drawn.
  const [, drawn] = useReducer((count: number) => count + 1, 0);
  useEffect(drawn, [drawn]);
  const notice = (
    <div className="screening-notice lpa-check" role="group" aria-labelledby={name ? id : questionId}>
      {name && <strong id={id}>{name}</strong>}
      <p id={questionId}>{check.question}</p>
      <div className="alr-add-actions">
        <button type="button" className="alr-add-cancel" disabled={disabled} onClick={save}>Save {check.stated}</button>
        <button type="button" className="alr-add-cancel" disabled={disabled} onClick={edit}>Edit</button>
      </div>
    </div>
  );
  if (!target) return notice;
  return target.current && createPortal(<div data-clarity-mask="true">{notice}</div>, target.current);
}
