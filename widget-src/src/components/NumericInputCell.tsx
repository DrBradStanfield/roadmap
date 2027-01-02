import { cellRange } from '@roadmap/health-core/cell-unit';
import { useId } from 'react';
import type React from 'react';
import { commaQuestion } from '@roadmap/health-core/parseNumber';
import { type Comparator } from '@roadmap/health-core/lab-limits';
import { numberText } from '@roadmap/health-core/typed-number';
import type { MetricType } from '@roadmap/health-core/units';
import { describedBy } from '../lib/aria';
import { UnitCheck, type UnitNotice } from './UnitCheck';
import { useRangeWait } from '../lib/useRangeWait';
import {
  type CellUnit,
  refuseTypedPast,
  metricNumberText,
  lineBreaksAsSpaces,
  hasNumericSyntax,
  mayStillFit,
  readNumericCell,
  NUMERIC_SYNTAX_GUIDANCE,
  comparatorSymbol,
  validateTypedValue,
} from '../lib/blood-test-cell';

export const ACTIVE_CELL = 'bt-input-active';
export const activeCellIn = (root: ParentNode | null | undefined) => root?.querySelector<HTMLElement>(`.${ACTIVE_CELL}`) ?? null;

/** Intercept paste and drop before the input strips line breaks, so "1\n2" becomes "1 2" instead of "12". */
export function insertedText(value: string, onText: (text: string) => void) {
  const insert = (input: HTMLInputElement, text: string) =>
    onText(lineBreaksAsSpaces(value.slice(0, input.selectionStart ?? value.length) + text + value.slice(input.selectionEnd ?? value.length)));
  return {
    onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => { e.preventDefault(); insert(e.currentTarget, e.clipboardData.getData('text')); },
    onDragOver: (e: React.DragEvent<HTMLInputElement>) => e.preventDefault(),
    onDrop: (e: React.DragEvent<HTMLInputElement>) => { e.preventDefault(); insert(e.currentTarget, e.dataTransfer.getData('text')); },
  };
}

export interface NumericInputCellProps {
  /** Omit for free-form lab rows. Local range checks need both metric and display. */
  unitNotice?: UnitNotice;
  metric?: MetricType;
  display?: CellUnit;
  /** For a free-form lab row: whether the text spells the row's own unit. */
  isOwnUnit?: (written: string) => boolean;
  value: string;
  onChange: (v: string) => void;
  wrapperClass: string;
  inputClass?: string;
  active?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  placeholder?: string;
  id?: string;
  ariaLabel?: string;
  /** Names the input from text on the page. Wins over ariaLabel. */
  ariaLabelledBy?: string;
  /** Takes precedence over validation so save failures stay visible. */
  externalError?: string | null;
  /** null means valid. undefined uses local validation. */
  validationResult?: string | null;
  onFocus?: () => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: React.Ref<HTMLInputElement>;
  /** The input holds the printed limit's bound. Drop the symbol on edit to make the value exact. */
  comparator?: Comparator;
}

/** Why a cell's text cannot be saved, or null. */
export function cellProblem({ metric, display, isOwnUnit = () => false, value }: Pick<NumericInputCellProps, 'metric' | 'display' | 'isOwnUnit' | 'value'>): string | null {
  const number = metric && display ? metricNumberText(metric, value, display) : numberText(value, isOwnUnit);
  return value !== '' && !hasNumericSyntax(number) ? NUMERIC_SYNTAX_GUIDANCE
    : metric && display ? validateTypedValue(metric, value, display).error
    : commaQuestion(number) ?? (value !== '' && readNumericCell(number) === undefined ? 'Enter a number' : null);
}

export function NumericInputCell({
  metric, display, isOwnUnit, value, onChange, unitNotice,
  wrapperClass, inputClass = 'bt-input',
  active, autoFocus, disabled, placeholder, id, ariaLabel, ariaLabelledBy, externalError, validationResult,
  onFocus, onBlur, onKeyDown, inputRef, comparator,
}: NumericInputCellProps) {
  const errorId = useId();
  const limitId = useId();
  const validationError = validationResult !== undefined ? validationResult : cellProblem({ metric, display, isOwnUnit, value });
  const questionId = useId();
  const rangeWait = useRangeWait(unitNotice?.check.question);
  const waits = rangeWait.waits('cell', value);
  const notice = !waits && unitNotice;
  const error = externalError ?? (waits ? null : validationError);
  const input = (
    <input
      ref={inputRef}
      // Number inputs can strip comma decimals before parsing.
      type="text"
      inputMode="decimal"
      pattern="[0-9.,]*"
      // Shrinks intrinsic min-content on iOS WebKit (default size=20) so empty
      // rows do not balloon max-content width.
      size={1}
      value={value}
      onChange={e => {
        const text = e.target.value;
        const range = metric && display && cellRange(metric, display);
        rangeWait.typed('cell', text, !!range && mayStillFit(text, range.min, range.max));
        onChange(text);
      }}
      {...insertedText(value, onChange)}
      // Free-form lab rows may need more digits (e.g. counts per µL).
      onBeforeInput={metric ? refuseTypedPast('value') : undefined}
      onKeyDown={e => { if (e.key === 'Enter') rangeWait.settle(); onKeyDown?.(e); }}
      onFocus={onFocus}
      onBlur={e => { rangeWait.settle(); onBlur?.(e); }}
      placeholder={placeholder}
      id={id}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-invalid={!!error || !!notice}
      // Use aria-describedby instead of title: title attributes are captured with the page.
      aria-describedby={describedBy(comparator && limitId, error && errorId, notice && questionId)}
      autoFocus={autoFocus}
      disabled={disabled}
      className={`${inputClass}${active ? ` ${ACTIVE_CELL}` : ''}${error ? ' bt-input-error' : ''}`}
    />
  );
  return (
    <div className={`bt-cell-value ${wrapperClass}`}>
      {/* Keep one wrapper element so dropping comparator preserves the input and its focus. */}
      <span className={comparator ? 'bt-cell-limit-row' : 'bt-cell-input-row'}>
        {comparator && <span id={limitId} className="bt-cell-limit">{comparatorSymbol(comparator)}</span>}
        {input}
      </span>
      <div className="bt-cell-foot">
        {error && <span className="bt-input-error-text" id={errorId}>{error}</span>}
      </div>
      {notice && <UnitCheck {...notice} questionId={questionId}/>}
    </div>
  );
}
