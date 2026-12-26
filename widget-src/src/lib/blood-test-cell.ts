import { asciiDigits, commaQuestion } from '@roadmap/health-core/parseNumber';
import type { MetricType, ValidationRange } from '@roadmap/health-core/units';
import { typedRangeError, cellLabel, cellRange, limitCellText, type CellUnit } from '@roadmap/health-core/cell-unit';
import { ENTER_A_NUMBER, hasNumericSyntax, NUMERIC_SYNTAX_GUIDANCE, readTypedValue as readPlainValue } from '@roadmap/health-core/cell-input';
import { trendRange } from '@roadmap/health-core/recent-trend';
import { numberText, refusesTypedChange, type TypedNumberField } from '@roadmap/health-core/typed-number';
import { sameMetricUnit } from '@roadmap/health-core/units-reported';

import type React from 'react';

export { type CellUnit, cellToSI, cellFromSI, cellDecimalPlaces, cellText, cellLabel, cellNumber } from '@roadmap/health-core/cell-unit';
export { comparatorSymbol } from '@roadmap/health-core/lab-limits';
export { mayStillFit } from '@roadmap/health-core/typed-number';

// Only for the birth year and the single-topic widgets, whose boxes take numbers only (Brad 2026-11-18).
// Dropping keys can leave another number, so a box that shows its error at once must not use these.
const blockKeysOutside = (allowed: RegExp) => (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.length === 1 && !allowed.test(e.key)) e.preventDefault();
};
export const blockBadNumericKeys = blockKeysOutside(/[0-9.,]/);
export const blockNonIntegerKeys = blockKeysOutside(/[0-9]/);

// Refuses a digit past the field's width, and a mark in a pressure box. Any other character stays in the box:
// dropping it would leave another number ("less than 5", "1:40", "1.2.3").
export function refuseTypedPast(field: TypedNumberField) {
  return (e: React.FormEvent<HTMLInputElement> & { data?: string | null }) => {
    if (e.data?.length !== 1 || !(field === 'pressure' ? /[0-9.,]/ : /[0-9]/).test(asciiDigits(e.data))) return;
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

export { sameAsSaved, restatesHeld, hasNumericSyntax, readNumericCell, NUMERIC_SYNTAX_GUIDANCE } from '@roadmap/health-core/cell-input';

// Text inputs remove line breaks. Keep a visible separator in state
// so DOM selection offsets and replacement pastes address the same text.
export const lineBreaksAsSpaces = (text: string): string => text.replace(/\r\n|[\r\n]/g, ' ');

/** The box's text by the shared rule (`numberText`): its number, or the text as it came. */
export const metricNumberText = (metric: MetricType, text: string, display: CellUnit): string =>
  numberText(text, written => sameMetricUnit(metric, cellLabel(metric, display), written));

export const readTypedValue = (metric: MetricType, typed: string, display: CellUnit): number | undefined =>
  readPlainValue(metric, metricNumberText(metric, typed, display), display);

export function validateTypedValue(
  metric: MetricType,
  typed: string,
  display: CellUnit,
): { error: string | null; range: ValidationRange; number?: number } {
  const range = cellRange(metric, display);
  if (typed === '') return { error: null, range };
  const text = metricNumberText(metric, typed, display);
  if (!hasNumericSyntax(text)) return { error: NUMERIC_SYNTAX_GUIDANCE, range };
  const n = readPlainValue(metric, text, display);
  if (n === undefined) return { error: commaQuestion(text) ?? ENTER_A_NUMBER, range };
  return { number: n, error: typedRangeError(metric, n, display), range };
}
