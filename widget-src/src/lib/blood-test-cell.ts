// Pure helpers shared by BloodTestTimeline's live matrix and the lab-upload
// review matrix. Anything that touches React state stays in the consuming
// components; everything here is data → data.

import { commaQuestion } from '@roadmap/health-core/parseNumber';
import { rangeFault, type MetricType, type ValidationRange } from '@roadmap/health-core/units';
import { rangeMessage, cellRange, cellToSI, limitCellText, type CellUnit } from '@roadmap/health-core/cell-unit';
import { ENTER_A_NUMBER, hasNumericSyntax, NUMERIC_SYNTAX_GUIDANCE, readTypedValue } from '@roadmap/health-core/cell-input';
import { statusOf, type GradeStatus } from '@roadmap/health-core/row-grade';
import { trendRange } from '@roadmap/health-core/recent-trend';
import { refusesTypedChange, type TypedNumberField } from '@roadmap/health-core/typed-number';

import type React from 'react';


// Whom a value is graded for (null: a known minor, US-07 AC6) lives in
// health-core beside rowTarget, which reads it too.
export type { Grading } from '@roadmap/health-core/row-target';
import type { Grading } from '@roadmap/health-core/row-target';

// The unit a cell is shown and typed in, and its conversions, live in health-core
// (cell-unit.ts), which the iPhone app reads too.
export { type CellUnit, cellToSI, cellFromSI, cellDecimalPlaces, cellText, cellLabel, cellNumber } from '@roadmap/health-core/cell-unit';
export { comparatorSymbol } from '@roadmap/health-core/lab-limits';

// Keystroke filters (US-02 AC4). Most of our numeric cells are type="text"
// (for inputMode/pattern control), and even type="number" doesn't reject
// letters in Safari — so filtering must happen here, not in the browser.
// Control keys (Backspace, Tab, arrows — key.length > 1) and shortcuts
// (cmd/ctrl/alt combos) always pass.
function blockKeysOutside(allowed: RegExp, e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.length === 1 && !allowed.test(e.key)) e.preventDefault();
}

/** Decimal fields: digits plus locale separators. */
export function blockBadNumericKeys(e: React.KeyboardEvent<HTMLInputElement>) {
  blockKeysOutside(/[0-9.,]/, e);
}

/** Integer-only fields (BP, birth year, pack-years): digits only. */
export function blockNonIntegerKeys(e: React.KeyboardEvent<HTMLInputElement>) {
  blockKeysOutside(/[0-9]/, e);
}

/** A text box's `onBeforeInput` for `field`: typed text that would break health-core's
 *  typing rule (one decimal mark, the field's digit widths; US-25 AC39) is not inserted,
 *  as the iPhone's boxes undo it. Only one typed character is judged: a paste or drop
 *  inserts longer text and goes on to the box's change handler, which cleans and checks it
 *  as before. A blank character passes: React reports Enter as "\r" where a browser has
 *  no TextEvent, and refusing it would stop the form's submit. */
export function refuseTypedPast(field: TypedNumberField) {
  return (e: React.FormEvent<HTMLInputElement> & { data?: string | null }) => {
    if (e.data?.length !== 1 || !e.data.trim()) return;
    const { value, selectionStart, selectionEnd } = e.currentTarget;
    const next = value.slice(0, selectionStart ?? value.length) + e.data + value.slice(selectionEnd ?? value.length);
    if (refusesTypedChange(field, value, next)) e.preventDefault();
  };
}

// The blood pressure auto-advance rules live in health-core, which the iPhone reads too.
export { bpDiaAdvance, bpSysAdvance } from '@roadmap/health-core/bp-advance';

/**
 * A trend's shape, for the grid's sparkline and the phone rows' trend: each
 * point's spot in a `width` x `height` box (2px padding), the line through the
 * exact points only, and the area under it down to `baseline`. A point printed
 * as a limit (`limits[i]`) keeps its spot, to be drawn hollow, and stays off
 * the line (US-12 AC20). Needs two points or more. The vertical range is at
 * least ±5% of the latest point (`trendRange`, US-62 AC8a).
 */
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

/** A saved core value as its cell shows it: a limit with its symbol, "> 1.55" (US-12 AC20). */
export const savedCellText = limitCellText;

// Reading typed text lives in health-core (cell-input.ts), which the shared upload reads too.
export { sameAsSaved, hasNumericSyntax, readNumericCell, readTypedValue, NUMERIC_SYNTAX_GUIDANCE } from '@roadmap/health-core/cell-input';

/** Text kept for refusal because stripping it could change the number
 *  (US-02 AC4). Lab flag arrows and a unit's own superscript ('5.2 ↑',
 *  '24 kg/m²') are not here, so they still strip. */
const CHANGES_THE_NUMBER = [
  /[\t\p{Pd}\p{Sk}\p{Lm}\p{Pi}\p{Pf}➖]/u, // a sign or dash in any script: '－5', '˗5', 'ー5'
  /(?![↑↓])\p{Sm}/u, // a comparison or approximation: '＜5', '~5'
  /(?![0-9])[\p{Nd}\p{Nl}]/u, // a non-ASCII digit or number letter: '1５', '1〇', '5Ⅴ'
  /(?:^|[^\p{L}])\p{No}|\p{No}[0-9.,]/u, // a superscript or fraction off a unit's letter, or touching a digit: '10³', '5 ½'
  /[0-9.,][eE]/, // exponent notation: '1e1'
];

/** Text inputs remove line breaks. Keep a visible separator in state too,
 *  so DOM selection offsets and replacement pastes address the same text. */
export const lineBreaksAsSpaces = (text: string): string => text.replace(/\r\n|[\r\n]/g, ' ');

/** Strip decorations only around a single numeric token (US-02 AC4).
 * Keep ambiguous text so validation and every save caller can refuse it. */
export function numericCellText(text: string): string {
  text = lineBreaksAsSpaces(text);
  if (CHANGES_THE_NUMBER.some((pattern) => pattern.test(text))) return text;
  const token = text.match(/^[^0-9.,]*([0-9.,]+)[^0-9.,]*$/);
  return token ? token[1] : /[0-9.,]/.test(text) ? text : '';
}

/** Whether a whole number still being typed could reach the range with more
 *  digits ("19" on the way to 190), so its range error waits for the field to
 *  be left (US-02 AC9). A number too big, or one no further digit can bring in
 *  ("3" for a waist of 40 to 200 cm), is wrong already and says so at once. */
export function mayStillFit(typed: string, min: number, max: number): boolean {
  const n = Number(typed);
  if (!/^\d+$/.test(typed) || n === 0) return false;
  for (let lo = n * 10, span = 10; lo <= max; lo *= 10, span *= 10) {
    if (lo + span - 1 >= min) return true;
  }
  return false;
}

/** Validate a typed display-unit value against the metric's range. */
export function validateTypedValue(
  metric: MetricType,
  typed: string,
  display: CellUnit,
): { error: string | null; range: ValidationRange } {
  const range = cellRange(metric, display);
  if (typed === '') return { error: null, range };
  if (!hasNumericSyntax(typed)) return { error: NUMERIC_SYNTAX_GUIDANCE, range };
  const n = readTypedValue(metric, typed, display);
  if (n === undefined) return { error: commaQuestion(typed) ?? ENTER_A_NUMBER, range };
  // Include the display unit in min/max errors so a user who typed (e.g.)
  // a mg/dL number into an mmol/L field can see the unit mismatch instead
  // of a bare "Max 22.6".
  const fault = rangeFault(range, n);
  return { error: fault ? rangeMessage(metric, display, fault) : null, range };
}

/** Live status from a typed display value (parsed + canonicalised). */
export function previewStatus(
  metric: MetricType, typed: string, display: CellUnit, grading: Grading,
): GradeStatus {
  const n = readTypedValue(metric, typed, display);
  if (n === undefined) return null;
  return statusOf(metric, cellToSI(metric, n, display), grading);
}
