
import { commaQuestion, parseLocalisedNumber } from './parseNumber';
import { cellFromSI, cellLabel, cellNumber, cellRange, cellText, cellToSI, isCellMetric, unitFits, type CellUnit } from './cell-unit';
import type { OfferedValue } from './import-review';
import type { ExtractedValue } from './lab-extraction';
import { withComparator } from './lab-limits';
import { opposite } from './units-machine';
import { rangeFault, type MetricType } from './units';
import { REVIEW_CELL_TEXT } from './upload-text';
import { asTyped } from './typed-number';

// typed and shown are in the typed unit. candidate and stored are in the record's unit.
// Never round the typed number. 3.24 over a shown 3.2 is a change.
export function sameAsSaved(typed: number, shown: string, candidate: number, stored: number): boolean {
  const seen = parseLocalisedNumber(shown);
  return (seen !== undefined && closeTo(typed, seen)) || closeTo(candidate, stored);
}

export const restatesHeld = (metric: MetricType, valueSI: number, unit: CellUnit, storedSI: number): boolean =>
  sameAsSaved(cellFromSI(metric, valueSI, unit), cellText(metric, storedSI, unit), valueSI, storedSI);

// A unit round trip leaves float noise.
function closeTo(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
}

// Keep the cells' unsigned decimal syntax separate from the clinical parser.
export const NUMERIC_SYNTAX_GUIDANCE = 'Type one decimal number, without signs, < > or spaces';
export const ENTER_A_NUMBER = 'Enter a number';

export const typedTextError = (text: string): string =>
  (!hasNumericSyntax(text.trim()) ? NUMERIC_SYNTAX_GUIDANCE : commaQuestion(text.trim()) ?? ENTER_A_NUMBER);

export function hasNumericSyntax(text: string): boolean {
  return /^[0-9.,]+$/.test(text);
}

// Free-form rows have no metric range for resolving grouped commas.
export function readNumericCell(text: string): number | undefined {
  return hasNumericSyntax(text) ? parseLocalisedNumber(text) : undefined;
}

// Return the number in the typed unit. Reject fractions in whole-number boxes
// so no box saves a value it shows rounded.
export function readTypedValue(metric: MetricType, typed: string, display: CellUnit): number | undefined {
  const n = hasNumericSyntax(typed) ? parseLocalisedNumber(typed, cellRange(metric, display)) : undefined;
  return n !== undefined && asTyped(metric, n) !== n ? undefined : n;
}

export function otherUnitOffer(metric: MetricType, text: string, display: CellUnit) {
  if (metric === 'lpa' || (display !== 'si' && display !== 'conventional')) return null;
  const n = readTypedValue(metric, text, display);
  if (n === undefined || !rangeFault(cellRange(metric, display), n)) return null;
  const unit = opposite(display);
  if (rangeFault(cellRange(metric, unit), n) || readTypedValue(metric, text, unit) !== n) return null;
  const label = cellLabel(metric, unit);
  return { unit, question: `Is this in ${label}?`, action: `Change to ${label}` };
}

// text includes any limit sign. current is the exact value Save would write, in SI for core values.
// cell is null for labs and core metrics the units table lacks.
export interface ShownValue { text: string; number: string; unit: string; current: number; cell: { metric: MetricType; unit: CellUnit } | null }

// editUnit is the unit the edit was typed in. Without it, the edit is rounded as a value read.
export function shownValue(at: OfferedValue, edit: number | undefined, unit: CellUnit, editUnit?: CellUnit): ShownValue {
  const comparator = edit === undefined ? at.value.comparator ?? null : null;
  if (at.kind === 'lab') {
    const number = String(edit ?? at.value.value);
    return { text: withComparator(number, comparator), number, unit: at.value.unit, current: edit ?? at.value.value, cell: null };
  }
  if (!isCellMetric(at.value.metric)) {
    const number = String(edit ?? at.value.displayValue);
    return { text: withComparator(number, comparator), number, unit: at.value.displayUnit, current: edit ?? at.value.valueSI, cell: null };
  }
  const metric = at.value.metric;
  const current = edit ?? at.value.valueSI;
  // Remove only the float noise a unit round trip leaves.
  const number = edit === undefined || editUnit !== unit ? cellNumber(metric, current, unit, comparator) : String(Number(cellFromSI(metric, edit, unit).toPrecision(12)));
  return { text: withComparator(number, comparator), number, unit: cellLabel(metric, unit), current, cell: { metric, unit } };
}

// Use the value as read, never the person's edit.
export function printedNote(v: Pick<ExtractedValue, 'metric' | 'valueSI' | 'displayValue' | 'displayUnit' | 'comparator' | 'unitGuessed'>, unit: CellUnit): string | null {
  const shown = isCellMetric(v.metric) ? Number(cellNumber(v.metric, v.valueSI, unit, v.comparator)) : v.displayValue;
  return v.unitGuessed || shown !== v.displayValue ? REVIEW_CELL_TEXT.printed(v.displayValue, v.displayUnit) : null;
}

// hold keeps the text and blocks Save. null means no change.
// edit is in SI for core values and the lab's own unit otherwise.
export function typedCommit(text: string, at: OfferedValue, edit: number | undefined, unit: CellUnit | null, editUnit?: CellUnit, finer?: string): { kind: 'hold' } | { kind: 'same' } | { kind: 'edit'; value: number } | null {
  if ((at.kind === 'core') !== (unit !== null)) return null;
  const metric = at.kind === 'core' ? at.value.metric : null;
  if (metric !== null && (!isCellMetric(metric) || !unitFits(metric, unit!))) return null;
  const t = text.trim();
  const shown = shownValue(at, edit, unit ?? 'si', editUnit);
  // finer is the conflict row's text shown one decimal finer.
  // Retyping the rounded display of an out-of-range value corrects it to the typed number.
  const valid = !metric || rangeFault(cellRange(metric, 'si'), shown.current) === null;
  if (valid && (t === shown.text || t === finer)) return { kind: 'same' };
  const typed = metric && unit ? readTypedValue(metric, t, unit) : readNumericCell(t);
  if (typed === undefined) return { kind: 'hold' };
  const candidate = metric && unit ? cellToSI(metric, typed, unit) : typed;
  return valid && sameAsSaved(typed, shown.number, candidate, shown.current) ? { kind: 'same' } : { kind: 'edit', value: candidate };
}
