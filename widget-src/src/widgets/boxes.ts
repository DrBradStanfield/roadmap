import { typedRangeError } from '@roadmap/health-core/cell-unit';
import { commaQuestion, parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { numberText } from '@roadmap/health-core/typed-number';
import { fromCanonicalValue, toCanonicalValue, type UnitSystem } from '@roadmap/health-core/units';
import { cmToFeetInches, feetInchesToCm, formatDisplayValue } from '@roadmap/health-core/units-display';
import { getValidationErrors, validateHealthInputs } from '@roadmap/health-core/validation';
import { convertValidationErrorsToUnits } from '@roadmap/health-core/validation-units';
import { NUMERIC_SYNTAX_GUIDANCE, hasNumericSyntax, metricNumberText, readTypedValue } from '../lib/blood-test-cell';

export type Field = 'height' | 'weight' | 'waist';
export const FIELDS: readonly Field[] = ['height', 'weight', 'waist'];
export const INPUT_OF = { height: 'heightCm', weight: 'weightKg', waist: 'waistCm' } as const;

export interface Measured { heightCm?: number; weightKg?: number; waistCm?: number }

// `text` holds feet for US height. `unit` keeps unreadable text in its original units.
// `entered` marks a user-supplied `base`. `typedIn` keeps its original units across switches.
export interface Box { text: string; inches: string; base?: number; entered: boolean; unit?: UnitSystem; typedIn?: UnitSystem }
export type Boxes = Record<Field, Box>;

function render(field: Field, value: number | undefined, system: UnitSystem): Pick<Box, 'text' | 'inches'> {
  if (value === undefined) return { text: '', inches: '' };
  if (field === 'height' && system === 'conventional') {
    const { feet, inches } = cmToFeetInches(value);
    return { text: String(feet), inches: String(inches) };
  }
  return { text: String(parseFloat(formatDisplayValue(field, value, system))), inches: '' };
}

export function boxesFor(values: Measured, system: UnitSystem): Boxes {
  const box = (field: Field): Box => ({ ...render(field, values[INPUT_OF[field]], system), base: values[INPUT_OF[field]], entered: false, unit: system });
  return { height: box('height'), weight: box('weight'), waist: box('waist') };
}

export function typed(box: Box, part: 'text' | 'inches', value: string, system: UnitSystem): Box {
  return { ...box, ...(system === 'si' ? { inches: '' } : {}), [part]: value, unit: system };
}

export type Reading =
  | { kind: 'blank' }
  | { kind: 'error'; message: string; part: Part }
  | { kind: 'value'; value: number; entered: boolean };
export type Part = 'text' | 'inches';

const WHOLE = /^\d+$/;
export const INCHES_OVER = 'Inches must be 0 to 11';

export const FITS = { feet: /^\d?$/, inches: /^(?:0?\d|1[01])?$/ };
const OWN = { feet: /^(?:ft\.?|feet|foot|['‘’′])$/i, inches: /^(?:in\.?|inch|inches|["“”″]|['‘’′]{2})$/i };
/** The whole number a feet or inches box's text gives, alone or with its unit (`9"`), or null. */
export const partNumber = (part: 'feet' | 'inches', text: string): string | null => {
  const number = numberText(text, written => OWN[part].test(written));
  return FITS[part].test(number) && (number || !text) ? number : null;
};

const UNFINISHED = /[.,]$/;

function numberIn(field: Field, text: string, system: UnitSystem): number | undefined {
  if (field === 'height' && system === 'conventional') return WHOLE.test(text.trim()) ? Number(text) : undefined;
  const t = metricNumberText(field, text, system);
  if (!hasNumericSyntax(t)) return undefined;
  if (UNFINISHED.test(t)) return undefined;
  return field === 'height' ? parseLocalisedNumber(t) : readTypedValue(field, t, system);
}

function sameAsFilled(field: Field, box: Box, system: UnitSystem): boolean {
  if (box.base === undefined || (box.unit !== undefined && box.unit !== system)) return false;
  const shown = render(field, box.base, system);
  const same = (typed: string, filled: string) => typed === filled || (numberIn(field, typed, system) ?? NaN) === numberIn(field, filled, system);
  return same(box.text, shown.text) && same(box.inches, shown.inches);
}

export function readBox(field: Field, box: Box, system: UnitSystem): Reading {
  // Check raw US height syntax before numeric parsing so refused pastes ("010", "8 ") are not accepted.
  if (field === 'height' && system === 'conventional' && (box.unit === undefined || box.unit === system)) {
    const [feet, inches] = [box.text, box.inches].map((text, i) => (text === text.trim() ? partNumber(i ? 'inches' : 'feet', text) : null));
    if (feet === null) return { kind: 'error', message: 'Enter a number', part: 'text' };
    if (inches === null) return { kind: 'error', message: /^\d\d$/.test(box.inches) ? INCHES_OVER : 'Enter a number', part: 'inches' };
    box = { ...box, text: feet, inches };
  }
  // Keep the exact canonical value for equivalent spellings of the rounded display.
  if (sameAsFilled(field, box, system)) return { kind: 'value', value: box.base!, entered: box.entered };
  const text = box.text.trim(), inches = box.inches.trim();
  if (text === '' && inches === '') return { kind: 'blank' };
  if (box.unit !== undefined && box.unit !== system) return { kind: 'error', message: 'Enter a number', part: 'text' };
  if (field === 'height' && system === 'conventional') {
    return { kind: 'value', value: feetInchesToCm(Number(text || 0), Number(inches || 0)), entered: true };
  }
  const n = numberIn(field, text, system);
  if (n !== undefined) return { kind: 'value', value: toCanonicalValue(field, n, system), entered: true };
  const number = metricNumberText(field, text, system);
  const message = field === 'height' ? 'Enter a number' : !hasNumericSyntax(number) ? NUMERIC_SYNTAX_GUIDANCE : commaQuestion(number) ?? 'Enter a number';
  return { kind: 'error', message, part: 'text' };
}

function rangeError(field: Field, value: number, system: UnitSystem, typedIn: UnitSystem): string | null {
  if (field === 'height') {
    const validation = validateHealthInputs({ heightCm: value });
    const fault = validation.errors ? getValidationErrors(validation.errors).heightCm : undefined;
    return fault ? convertValidationErrorsToUnits({ heightCm: fault }, system).heightCm : null;
  }
  // A unit switch must not change a weight or waist entry's range error.
  return typedRangeError(field, fromCanonicalValue(field, value, typedIn), typedIn);
}

// Only write fields in `entered`. Prefilled record values are never written.
export function readBoxes(boxes: Boxes, system: UnitSystem): {
  values: Measured; entered: Set<Field>; errors: Record<string, string>; parts: Partial<Record<Field, Part>>;
} {
  const values: Measured = {}, entered = new Set<Field>(), errors: Record<string, string> = {}, parts: Partial<Record<Field, Part>> = {};
  for (const field of FIELDS) {
    const reading = readBox(field, boxes[field], system);
    if (reading.kind === 'blank') {
      if (field === 'height') { errors.heightCm = 'Required'; parts.height = 'text'; }
      continue;
    }
    if (reading.kind === 'error') { errors[INPUT_OF[field]] = reading.message; parts[field] = reading.part; continue; }
    const box = boxes[field];
    const fault = reading.entered ? rangeError(field, reading.value, system, (reading.value === box.base && box.typedIn) || system) : null;
    if (fault) { errors[INPUT_OF[field]] = fault; parts[field] = 'text'; continue; }
    values[INPUT_OF[field]] = reading.value;
    if (reading.entered) entered.add(field);
  }
  return { values, entered, errors, parts };
}

export function switchBoxes(boxes: Boxes, from: UnitSystem, to: UnitSystem): Boxes {
  const out = { ...boxes };
  for (const field of FIELDS) {
    const reading = readBox(field, boxes[field], from);
    const typedIn = reading.kind === 'value' && reading.entered ? (reading.value === boxes[field].base && boxes[field].typedIn) || from : undefined;
    if (reading.kind === 'value') out[field] = { ...render(field, reading.value, to), base: reading.value, entered: reading.entered, unit: to, typedIn };
  }
  return out;
}

// Settling a save replaces differing text. Never settle over a newer edit.
export function settle(field: Field, box: Box, value: number | undefined, system: UnitSystem): Box {
  if (value === undefined) return box;
  const reading = readBox(field, box, system);
  if (reading.kind === 'value' && reading.value === value) return { ...box, base: value, entered: false };
  return { ...render(field, value, system), base: value, entered: false, unit: system };
}
