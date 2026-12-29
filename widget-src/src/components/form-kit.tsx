import { jumpTo } from '../lib/after-jump';
import { flushSync } from 'react-dom';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { describedBy } from '../lib/aria';
import type { useRangeWait } from '../lib/useRangeWait';
import type { HealthInputs, ScreeningInputs } from '@roadmap/health-core/types';
import type { UnitSystem } from '@roadmap/health-core/units';
import type { FormField } from '@roadmap/health-core/input-form';
import { OFF_LIST_LABEL } from '@roadmap/health-core/medication-fields';

export const focusById = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());
// At once: a frame later, the "c" of "178 cm" can land in the box being left. Draw this key first, so leaving reads it.
export const jumpToId = (id: string, after: RegExp) => {
  flushSync(() => {});
  jumpTo(document.getElementById(id) as HTMLInputElement | null, after);
};

/** `also` describes the box even when no error is shown. */
export function errorAria(errorId: string, errors: unknown[], also?: string) {
  const shown = errors.some(Boolean);
  return { 'aria-invalid': shown || undefined, 'aria-describedby': describedBy(also, shown && errorId) };
}

// Never use the recorded answer's own text as the option key.
export const OFF_LIST = 'recorded-off-list';

export const selectId = (key: string) => key.replace(/_/g, '-');

export type ChoiceField = Extract<FormField, { kind: 'choice' }>;

// "Other (recorded)" must be first. Picking it must leave the recorded answer alone.
export function fieldChoice(field: ChoiceField, pick: (value: string) => void) {
  const offList = field.options[0]?.label === OFF_LIST_LABEL;
  const key = (value: string) => (offList && value === field.value ? OFF_LIST : value);
  return {
    value: key(field.value),
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { if (e.target.value !== OFF_LIST) pick(e.target.value); },
    children: field.options.map(opt => <option key={opt.value} value={key(opt.value)} disabled={opt.disabled}>{opt.label}</option>),
  };
}

export interface ScreeningDraw {
  /** Sends one screening answer and the clears it implies. */
  writeScreening: (scr: ScreeningInputs, key: string, value: string) => void;
  renderScreeningDateInput: (scr: ScreeningInputs, key: string, label: string, options?: { futureOnly?: boolean; min?: string }) => ReactNode;
}

export function screeningField(field: FormField, scr: ScreeningInputs, draw: ScreeningDraw, { id }: { id?: string } = {}) {
  if (field.kind === 'month') return draw.renderScreeningDateInput(scr, field.key, field.label, { futureOnly: field.when === 'future', min: field.min });
  if (field.kind !== 'choice') return null;
  const selectIdOf = id ?? selectId(field.key);
  return (
    <div className="health-field">
      <label htmlFor={selectIdOf}>{field.label}</label>
      <select id={selectIdOf} {...fieldChoice(field, (value) => draw.writeScreening(scr, field.key, value))}/>
    </div>
  );
}

export interface FormKit {
  inputs: Partial<HealthInputs>;
  rawInputs: Record<string, string>;
  setRawInputs: Dispatch<SetStateAction<Record<string, string>>>;
  /** Field errors excluding range errors held back while typing. */
  errors: Record<string, string>;
  /** `unit` is the unit a weight or waist was typed in. */
  updateField: <K extends keyof HealthInputs>(field: K, value: HealthInputs[K] | undefined, unit?: UnitSystem) => void;
  /** Reads a box's text by the shared rule (`numberText`), in the unit it shows. `refused` text is not a clear. */
  read: (field: string, text: string) => { number: number | undefined; refused: boolean };
  /** Why each box's text cannot be read; absent or empty when it can. */
  unreadable: Record<string, string>;
  /** A field's allowed range, in the unit it shows. */
  range: (field: string) => { min: number; max: number };
  /** Tells the range wait what was typed. */
  typeIn: (field: string, raw: string) => void;
  blurOnWheel: (e: React.WheelEvent<HTMLInputElement>) => void;
  /** Enter shows a held range error. */
  settleOnEnter: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  /** Whether the record has loaded, so a blur or Enter may auto-save. */
  autoSaveGate: boolean;
  rangeWait: ReturnType<typeof useRangeWait>;
}
