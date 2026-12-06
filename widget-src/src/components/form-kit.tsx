// The form's shared helpers and state: what InputPanel hands each of its
// sections (screening first; more to follow as InputPanel splits).
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { openHistoryLightbox } from '../lib/roadmap-data';
import { describedBy } from '../lib/aria';
import type { useRangeWait } from '../lib/useRangeWait';
import type { HealthInputs, ScreeningInputs } from '@roadmap/health-core/types';
import type { UnitSystem } from '@roadmap/health-core/units';
import type { FormField } from '@roadmap/health-core/input-form';
import { OFF_LIST_LABEL } from '@roadmap/health-core/medication-form';

/** Every surface opens metric history in the local lightbox. */
export const interceptHistory = (metric: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
  if (openHistoryLightbox(metric, e.currentTarget)) e.preventDefault();
};

/** Focuses an element by id on the next frame, once React has drawn it. */
export const focusById = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());

/** A box's aria-invalid and aria-describedby while any of `errors` is shown as the text with id `errorId`,
 *  as the matrices' cells do (US-02 AC5a); `also` describes it either way. */
export function errorAria(errorId: string, errors: unknown[], also?: string) {
  const shown = errors.some(Boolean);
  return { 'aria-invalid': shown || undefined, 'aria-describedby': describedBy(also, shown && errorId) };
}

/** The key of a recorded answer the list has no option for: never the answer's own text (US-09 AC7l). */
const OFF_LIST = 'recorded-off-list';

/** A one-select question's id: its key with hyphens (a dosed drug's selects are `<drug>-name` and `<drug>-dose`). */
export const selectId = (key: string) => key.replace(/_/g, '-');

/** A choice question of a health-core form descriptor. */
export type ChoiceField = Extract<FormField, { kind: 'choice' }>;

/**
 * A select drawing a choice question, whose options show what the record holds (health-core's
 * optionsShowing): its value, its change and its options. An answer off the list shows as its
 * "Other (recorded)" option under a fixed key, and picking that key writes nothing, since it is
 * what the record already holds.
 */
export function fieldChoice(field: ChoiceField, pick: (value: string) => void) {
  const offList = field.options[0]?.label === OFF_LIST_LABEL;
  const key = (value: string) => (offList && value === field.value ? OFF_LIST : value);
  return {
    value: key(field.value),
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { if (e.target.value !== OFF_LIST) pick(e.target.value); },
    children: field.options.map(opt => <option key={opt.value} value={key(opt.value)} disabled={opt.disabled}>{opt.label}</option>),
  };
}

/** What a screening card draws its questions with: InputPanel's write and month picker. */
export interface ScreeningDraw {
  /** Sends one screening answer and the clears it implies. */
  writeScreening: (scr: ScreeningInputs, key: string, value: string) => void;
  /** A screening's month and year pickers. */
  renderScreeningDateInput: (scr: ScreeningInputs, key: string, label: string, options?: { futureOnly?: boolean; min?: string }) => ReactNode;
}

/** A screening question as both screening cards draw it: a month through the month picker, a choice as a select
 *  under its label (id: its key with hyphens unless given), `after` beneath it. Null for any other kind. */
export function screeningField(field: FormField, scr: ScreeningInputs, draw: ScreeningDraw, { id, after }: { id?: string; after?: ReactNode } = {}) {
  if (field.kind === 'month') return draw.renderScreeningDateInput(scr, field.key, field.label, { futureOnly: field.when === 'future', min: field.min });
  if (field.kind !== 'choice') return null;
  const selectIdOf = id ?? selectId(field.key);
  return (
    <div className="health-field">
      <label htmlFor={selectIdOf}>{field.label}</label>
      <select id={selectIdOf} {...fieldChoice(field, (value) => draw.writeScreening(scr, field.key, value))}/>
      {after}
    </div>
  );
}

export interface FormKit {
  inputs: Partial<HealthInputs>;
  /** Text typed into a box, by field, while it is being typed. */
  rawInputs: Record<string, string>;
  setRawInputs: Dispatch<SetStateAction<Record<string, string>>>;
  /** Field errors, less any range error held back while typing (US-02 AC9). */
  errors: Record<string, string>;
  /** One field's new value; `unit`: the unit a weight or waist was typed in. */
  updateField: <K extends keyof HealthInputs>(field: K, value: HealthInputs[K] | undefined, unit?: UnitSystem) => void;
  /** Records whether the box can be read; false means leave the saved value alone. */
  readable: (field: string, e: React.ChangeEvent<HTMLInputElement>) => boolean;
  /** Boxes holding text the browser could not read (US-02 AC7). */
  unreadable: Record<string, boolean>;
  /** A field's allowed range, in the unit it shows. */
  range: (field: string) => { min: number; max: number };
  /** Tells the range wait what was typed, so a range error may wait (US-02 AC9). */
  typeIn: (field: string, raw: string) => void;
  blurOnWheel: (e: React.WheelEvent<HTMLInputElement>) => void;
  /** Enter shows a held range error. */
  settleOnEnter: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  /** Whether the record has loaded, so a blur or Enter may auto-save. */
  autoSaveGate: boolean;
  rangeWait: ReturnType<typeof useRangeWait>;
}
