import { useId } from 'react';
import { unitSwapQuestion } from '@roadmap/health-core/units-reported';
import type { MetricType } from '@roadmap/health-core/units';
import { cellLabel, type CellUnit } from '../lib/blood-test-cell';

export function checkCellUnit(metric: MetricType, value: number, display: CellUnit) {
  const unit = cellLabel(metric, display);
  const question = unitSwapQuestion(metric, value, unit);
  return question ? { question, stated: `${value} ${unit}` } : null;
}

export function UnitCheck({ check, name, disabled, save, edit }: {
  check: { question: string; stated: string };
  name: string;
  disabled?: boolean;
  save: () => void;
  edit: () => void;
}) {
  const id = useId();
  return (
    <div className="screening-notice lpa-check" role="group" aria-labelledby={id}>
      <strong id={id}>{name}</strong>
      <p role="status">{check.question}</p>
      <div className="alr-add-actions">
        <button type="button" className="alr-add-cancel" disabled={disabled} onClick={save}>Save {check.stated}</button>
        <button type="button" className="alr-add-cancel" disabled={disabled} onClick={edit}>Edit</button>
      </div>
    </div>
  );
}
