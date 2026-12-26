import { commaQuestion } from '@roadmap/health-core/parseNumber';
import { BLOOD_TEST_METRICS } from '@roadmap/health-core/mappings';
import type { MetricType, ValidationRange } from '@roadmap/health-core/units';
import { typedRangeError, cellRange, limitCellText, type CellUnit } from '@roadmap/health-core/cell-unit';
import { ENTER_A_NUMBER, hasNumericSyntax, NUMERIC_SYNTAX_GUIDANCE, readTypedValue } from '@roadmap/health-core/cell-input';
import { trendRange } from '@roadmap/health-core/recent-trend';
import { refusesTypedChange, type TypedNumberField } from '@roadmap/health-core/typed-number';

import type React from 'react';

export { type CellUnit, cellToSI, cellFromSI, cellDecimalPlaces, cellText, cellLabel, cellNumber } from '@roadmap/health-core/cell-unit';
export { comparatorSymbol } from '@roadmap/health-core/lab-limits';
export { mayStillFit } from '@roadmap/health-core/typed-number';

const SIGN = /\p{Pd}|(?![↑↓])\p{Sm}/u;

// Dropping the sign of a blood test's "<5" would leave an exact 5, so those boxes keep it and refuse the text.
// No metric means a lab value.
export const isBloodTest = (metric?: string) => !metric || BLOOD_TEST_METRICS.includes(metric);

// Even type="number" accepts letters in Safari.
function blockKeysOutside(allowed: RegExp, e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.length === 1 && !allowed.test(e.key)) e.preventDefault();
}

export function blockBadNumericKeys(e: React.KeyboardEvent<HTMLInputElement>, bloodTest = false) {
  if (!bloodTest || !SIGN.test(e.key)) blockKeysOutside(/[0-9.,]/, e);
}

export function blockNonIntegerKeys(e: React.KeyboardEvent<HTMLInputElement>) {
  blockKeysOutside(/[0-9]/, e);
}

// Number inputs expose no caret.
export function refuseTypedNumber(e: React.ChangeEvent<HTMLInputElement>, old: string, bloodTest = false): boolean {
  const { inputType, data } = e.nativeEvent as InputEvent;
  return inputType === 'insertText' && data?.length === 1 && !(bloodTest && SIGN.test(data)) && refusesTypedChange('value', old, e.target.value);
}

// React can report Enter as "\r". Refusing it would stop form submission.
// Leave longer pastes and drops to the change handler.
export function refuseTypedPast(field: TypedNumberField, bloodTest = false) {
  return (e: React.FormEvent<HTMLInputElement> & { data?: string | null }) => {
    if (e.data?.length !== 1 || !e.data.trim() || (bloodTest && SIGN.test(e.data))) return;
    const { value, selectionStart, selectionEnd } = e.currentTarget;
    const next = value.slice(0, selectionStart ?? value.length) + e.data + value.slice(selectionEnd ?? value.length);
    if (refusesTypedChange(field, value, next)) e.preventDefault();
  };
}

export { bpDiaAdvance, bpSysAdvance } from '@roadmap/health-core/bp-advance';

// Needs at least two points. A limit keeps its spot for a hollow point
// and stays off the line.
export function trendGeometry(points: number[], limits: boolean[] | undefined, width: number, height: number, baseline: number) {
  const { low, high } = trendRange(points), span = high - low;
  const pad = 2;
  const coords = points.map((v, i) => [
    pad + (i / (points.length - 1)) * (width - pad * 2),
    height - pad - ((v - low) / span) * (height - pad * 2),
  ] as const);
  const exact = coords.filter((_, i) => !limits?.[i]);
  const line = exact.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = exact.length >= 2
    ? `${line} L${exact[exact.length - 1][0].toFixed(1)},${baseline} L${exact[0][0].toFixed(1)},${baseline} Z` : null;
  return { coords, exact, line, area };
}

export const savedCellText = limitCellText;

export { sameAsSaved, restatesHeld, hasNumericSyntax, readNumericCell, readTypedValue, NUMERIC_SYNTAX_GUIDANCE } from '@roadmap/health-core/cell-input';

// Stripping this text could change the number. Lab flag arrows and a unit's
// own superscript can still be stripped.
const CHANGES_THE_NUMBER = [
  SIGN,
  /[\t\p{Sk}\p{Lm}\p{Pi}\p{Pf}➖]/u,
  /(?![0-9])[\p{Nd}\p{Nl}]/u,
  /(?:^|[^\p{L}])\p{No}|\p{No}[0-9.,]/u,
  /[0-9.,][eE]/,
];

// Text inputs remove line breaks. Keep a visible separator in state
// so DOM selection offsets and replacement pastes address the same text.
export const lineBreaksAsSpaces = (text: string): string => text.replace(/\r\n|[\r\n]/g, ' ');

// Keep ambiguous text so validation and every save caller can refuse it.
export function numericCellText(text: string): string {
  text = lineBreaksAsSpaces(text);
  if (CHANGES_THE_NUMBER.some((pattern) => pattern.test(text))) return text;
  const token = text.match(/^[^0-9.,]*([0-9.,]+)[^0-9.,]*$/);
  return token ? token[1] : /[0-9.,]/.test(text) ? text : '';
}

export function validateTypedValue(
  metric: MetricType,
  typed: string,
  display: CellUnit,
): { error: string | null; range: ValidationRange; number?: number } {
  const range = cellRange(metric, display);
  if (typed === '') return { error: null, range };
  if (!hasNumericSyntax(typed)) return { error: NUMERIC_SYNTAX_GUIDANCE, range };
  const n = readTypedValue(metric, typed, display);
  if (n === undefined) return { error: commaQuestion(typed) ?? ENTER_A_NUMBER, range };
  return { number: n, error: typedRangeError(metric, n, display), range };
}
