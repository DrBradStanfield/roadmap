import type { MetricType } from '@roadmap/health-core/units';
import { longDate } from '@roadmap/health-core/upload-text';
import { type CellUnit, blockBadNumericKeys, isBloodTest } from '../lib/blood-test-cell';
import { NumericInputCell } from './NumericInputCell';

export const SAME_SLOT = 'This test already has a value on that day in another column.';

export const cellName = (test: string, day: string, draft = false) => [test, draft && 'New', longDate(day)].filter(Boolean).join(', ');

interface BackfillCellProps {
  metric: MetricType;
  /** The cell's spoken name (`cellName`), never a value. */
  name: string;
  display: CellUnit;
  value: string;
  /** Why the typed value cannot be saved, such as SAME_SLOT. */
  error?: string | null;
  /** Validation in the original unit. Omit to check the shown text. */
  validationResult?: string | null;
  active: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onEnter: () => void;
  onChange: (v: string) => void;
  /** Second-from-right column highlight for vitals backfill cells. */
  pinned?: boolean;
  draft?: boolean;
}

export function BackfillCell({ metric, name, display, value, error, validationResult, active, onFocus, onBlur, onEnter, onChange, pinned, draft }: BackfillCellProps) {
  return (
    <NumericInputCell
      metric={metric}
      display={display}
      value={value}
      externalError={error}
      validationResult={validationResult}
      onChange={onChange}
      wrapperClass={draft ? 'bt-cell-input bt-cell-draft' : `bt-cell-backfill${pinned ? ' bt-cell-pinned' : ''}`}
      inputClass={draft ? undefined : 'bt-input bt-input-backfill'}
      active={active}
      placeholder="—"
      ariaLabel={name}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={e => {
        blockBadNumericKeys(e, isBloodTest(metric));
        if (e.key === 'Enter') { e.preventDefault(); onEnter(); }
      }}
    />
  );
}
