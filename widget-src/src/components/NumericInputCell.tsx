// Numeric input cell shared by BloodTestTimeline (live matrix) and
// ReviewTable (upload review matrix). Space for an error message prevents the input from shifting when state changes.
//
// Visual is driven by .bt-cell-* classes — the parent passes wrapperClass
// to position the cell + signal mode (input / correcting / draft / review).

import { useId } from 'react';
import type React from 'react';
import { commaQuestion } from '@roadmap/health-core/parseNumber';
import { type Comparator } from '@roadmap/health-core/lab-limits';
import type { MetricType } from '@roadmap/health-core/units';
import { describedBy } from '../lib/aria';
import { useRangeWait } from '../lib/useRangeWait';
import {
  type CellUnit,
  blockBadNumericKeys,
  refuseTypedPast,
  numericCellText,
  lineBreaksAsSpaces,
  hasNumericSyntax,
  mayStillFit,
  readNumericCell,
  NUMERIC_SYNTAX_GUIDANCE,
  comparatorSymbol,
  validateTypedValue,
} from '../lib/blood-test-cell';

/** The highlight on the cell being filled, by the user or the chat (styles.css). */
export const ACTIVE_CELL = 'bt-input-active';
/** The first highlighted cell in `root`: a phone's chat hand-off scrolls to it and focuses it (US-16 AC2). */
export const activeCellIn = (root: ParentNode | null | undefined) => root?.querySelector<HTMLElement>(`.${ACTIVE_CELL}`) ?? null;

/** Paste and drop write their text in place of the selection, read before a text input removes spreadsheet line
 *  separators, which become visible spaces, so "1\n2" never joins into 12 (US-02 AC4). Shared by every numeric input. */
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
  /** Omit for free-form rows (lab values not in the algorithm). Without a
   *  metric the cell has no range check; it only asks about an
   *  ambiguous comma ("1,234", US-02 AC7). */
  metric?: MetricType;
  display?: CellUnit;
  value: string;
  onChange: (v: string) => void;
  /** Outer wrapper class (appended to bt-cell-value). */
  wrapperClass: string;
  /** Inner input class. Defaults to "bt-input". */
  inputClass?: string;
  active?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  /** Ids of visible text that describes the input. The label stays
   *  value-free; values are heard from that text (US-13 AC10). */
  ariaDescribedBy?: string;
  /** Caller-supplied error (e.g. save failure) — takes precedence over
   *  the local validation error so retry feedback is visible inline. */
  externalError?: string | null;
  /** Canonical validation for an untouched stored/extracted value, or the
   *  review's edited quantity. Undefined uses local text/range validation. */
  validationResult?: string | null;
  onFocus?: () => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: React.Ref<HTMLInputElement>;
  /** Shown under the input, inside the cell (a review cell's own unit, US-35 AC6). */
  note?: React.ReactNode;
  /** The value is a printed limit, its bound in the input: the symbol shows
   *  before it (US-12 AC20).
   *  The caller drops it once the text is edited, which makes it exact. */
  comparator?: Comparator;
}

export function NumericInputCell({
  metric, display, value, onChange,
  wrapperClass, inputClass = 'bt-input',
  active, autoFocus, disabled, placeholder, ariaLabel, ariaDescribedBy, externalError, validationResult,
  onFocus, onBlur, onKeyDown = blockBadNumericKeys, inputRef, note, comparator,
}: NumericInputCellProps) {
  const errorId = useId();
  const limitId = useId();
  const checked = metric && display ? validateTypedValue(metric, value, display) : null;
  const validationError = validationResult !== undefined ? validationResult
    : value !== '' && !hasNumericSyntax(value) ? NUMERIC_SYNTAX_GUIDANCE
    : checked ? checked.error
    : commaQuestion(value) ?? (value !== '' && readNumericCell(value) === undefined ? 'Enter a number' : null);
  // US-02 AC9: a range error more digits could still fix waits ("4" on the way to 45 cm).
  const rangeWait = useRangeWait();
  const waits = !!validationError && rangeWait.waits('cell', value);
  const error = externalError ?? (waits ? null : validationError);
  const input = (
    <input
      ref={inputRef}
      // type="text" not "number" — number inputs strip comma decimals in
      // European locales before parseLocalisedNumber can normalise them.
      type="text"
      inputMode="decimal"
      pattern="[0-9.,]*"
      // `size={1}` shrinks the input's intrinsic min-content on iOS
      // WebKit (default `size=20` ≈ 280px) so flex-basis dominates.
      // Without it, an all-empty row balloons in `width: max-content`
      // calculations and stretches the matrix scroll width.
      size={1}
      value={value}
      // Keep ambiguous syntax invalid instead of joining numeric tokens.
      onChange={e => {
        const text = numericCellText(e.target.value);
        rangeWait.typed('cell', text, !!checked && mayStillFit(text, checked.range.min, checked.range.max));
        onChange(text);
      }}
      {...insertedText(value, text => onChange(numericCellText(text)))}
      // A known metric's cell only: a free-form lab row's value may need more digits (a count per µL).
      onBeforeInput={metric ? refuseTypedPast('value') : undefined}
      onKeyDown={e => { if (e.key === 'Enter') rangeWait.settle(); onKeyDown(e); }}
      onFocus={onFocus}
      onBlur={e => { rangeWait.settle(); onBlur?.(e); }}
      placeholder={placeholder}
      aria-label={ariaLabel}
      aria-invalid={!!error}
      // The visible error, not a title: a title is captured with the page (US-13 AC10).
      aria-describedby={describedBy(comparator && limitId, ariaDescribedBy, error && errorId)}
      autoFocus={autoFocus}
      disabled={disabled}
      className={`${inputClass}${active ? ` ${ACTIVE_CELL}` : ''}${error ? ' bt-input-error' : ''}`}
    />
  );
  return (
    <div className={`bt-cell-value ${wrapperClass}`}>
      {/* A printed limit's symbol before its bound (US-12 AC20). One tree
          either way, so the edit that drops the symbol keeps the input, and its focus. */}
      <span className={comparator ? 'bt-cell-limit-row' : 'bt-cell-input-row'}>
        {comparator && <span id={limitId} className="bt-cell-limit">{comparatorSymbol(comparator)}</span>}
        {input}
      </span>
      {note}
      <div className="bt-cell-foot">
        {error && <span className="bt-input-error-text" id={errorId}>{error}</span>}
      </div>
    </div>
  );
}
