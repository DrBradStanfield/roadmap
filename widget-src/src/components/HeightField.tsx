// The height field: a cm box, or a feet and inches pair in US units, with the
// unit pill in its label. One field for the full app's About you (HeightField,
// on the form's state) and the single-topic widgets (HeightBoxes, on their own
// state), so a fix to the boxes lands in both (US-74, Brad 2026-11-18). Its
// styles are fields.css, which both bundles carry.
import { useEffect, useReducer } from 'react';
import { focusById, type FormKit } from './form-kit';
import { refuseTypedNumber, blockBadNumericKeys } from '../lib/blood-test-cell';
import type { useAutoAdvance } from '../lib/useAutoAdvance';
import { FIELD_METRIC_MAP } from '@roadmap/health-core/mappings';
import { type UnitSystem } from '@roadmap/health-core/units';
import { getDisplayRange, cmToFeetInches, feetInchesToCm } from '@roadmap/health-core/units-display';
import { asciiDigits, parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { typedFeetInches } from '@roadmap/health-core/typed-profile';

/** What the feet and inches boxes show (US-02 AC11, H433): a height from the form, or the digits typed in
 *  them with the height those digits wrote. Changed only by `transition`. */
export type HeightPairState =
  | { shows: 'height'; feet: string; inches: string }
  | { shows: 'typed'; feet: string; inches: string; cm: number | undefined };

/** The boxes' own edit, or the form's height and units as they now stand. */
export type HeightPairEvent =
  | { type: 'typed'; feet: string; inches: string }
  | { type: 'height'; heightCm: number | undefined; unitSystem: UnitSystem };

/** The height the boxes' digits write; none once both are empty. */
export const typedHeightCm = (feet: string, inches: string): number | undefined => {
  const typed = typedFeetInches(feet, inches);
  return typed ? feetInchesToCm(typed.feet, typed.inches) : undefined;
};

const EMPTY: HeightPairState = { shows: 'height', feet: '', inches: '' };

/** The boxes showing a height, the same state when they already do. */
const showing = (state: HeightPairState, feet: string, inches: string): HeightPairState =>
  state.shows === 'height' && state.feet === feet && state.inches === inches ? state : { shows: 'height', feet, inches };

export function transition(state: HeightPairState, event: HeightPairEvent): HeightPairState {
  if (event.type === 'typed') return { shows: 'typed', feet: event.feet, inches: event.inches, cm: typedHeightCm(event.feet, event.inches) };
  const { heightCm, unitSystem } = event;
  // Metric, or no height in the form (an erase): empty, so a height typed again saves (US-02 AC11a).
  if (unitSystem === 'si' || heightCm === undefined) return showing(state, '', '');
  // The boxes' own edit, back as the form's height, keeps what was typed (US-02 AC11).
  if (state.shows === 'typed' && state.cm === heightCm) return state;
  // Any other height shows, the one typed here too once another replaced it (US-02 AC11b).
  const { feet, inches } = cmToFeetInches(heightCm);
  return showing(state, String(feet), String(inches));
}

/** Feet/inches state for US height input. InputPanel owns it, so what was
 *  typed outlives the Height row closing and the onboarding's boxes turning
 *  into rows (US-02 AC11). */
export function useHeightPair(heightCm: number | undefined, unitSystem: UnitSystem) {
  const [pair, send] = useReducer(transition, EMPTY);
  // The form's height and units, on load, from elsewhere, on a units switch, and after the boxes' own edit.
  useEffect(() => { send({ type: 'height', heightCm, unitSystem }); }, [heightCm, unitSystem]);
  return { heightFeet: pair.feet, heightInches: pair.inches, typed: (feet: string, inches: string) => send({ type: 'typed', feet, inches }) };
}

type HeightPair = ReturnType<typeof useHeightPair>;

// Imperial height, feet then inches: could some inches still bring it in range ("1" may be 10 or 11)?
const heightMayFit = (feet: string, inches: string, inFeet: boolean) => {
  const { min, max } = getDisplayRange(FIELD_METRIC_MAP.heightCm!, 'si');
  const choices = inFeet || inches === '' ? [...Array(12).keys()] : inches === '1' ? [1, 10, 11] : [parseInt(inches, 10) || 0];
  return choices.some(i => { const cm = feetInchesToCm(parseInt(feet, 10) || 0, i); return cm >= min && cm <= max; });
};

/** The boxes' ids: the full app's own, or a widget block's, so two blocks never share one (US-74 review U1). */
export interface HeightIds { cm: string; feet: string; inches: string }
const APP_IDS: HeightIds = { cm: 'heightCm', feet: 'heightFeet', inches: 'heightInches' };

/** Feet and inches take digits only, as typed (US-02 AC4); Arabic-Indic digits read as their ASCII twins, as on
 *  the iPhone (US-02 AC23). */
const digits = (text: string) => asciiDigits(text).replace(/[^0-9]/g, '');

export interface HeightBoxesProps {
  unitSystem: UnitSystem;
  ids?: HeightIds;
  /** Unanswered: the field asks for attention. */
  attention: boolean;
  /** The line under the boxes, if any. */
  error?: string;
  /** Marks the boxes as at fault (their `error` class). The widget passes false and styles
   *  [aria-invalid] instead: no class there varies with an entry (US-74 AC5). */
  invalid: boolean;
  /** The cm box's text and range, metric only. */
  cm: string;
  range: { min: number; max: number };
  onCm: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onCmBlur: () => void;
  /** The feet and inches boxes' digits, US only. */
  feet: string;
  inches: string;
  onFeet: (value: string) => void;
  onInches: (value: string) => void;
  /** The focus left the pair, not one box for the other (Codex R2). */
  onPairLeave: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  /** The unit pill in the label; false where the host has its own units control (the widget's Metric/US
   *  switch): the label then names the unit in words and points at the box in use. */
  pill?: boolean;
  /** Where given, a paste or drop into feet or inches that would not leave whole digits that fit is refused
   *  whole, never cut down to another number, and handed here with the text it would leave (US-74 review F2). Without it, About you's boxes
   *  keep digits only, as typed. */
  onRefused?: (part: 'feet' | 'inches', text: string) => void;
}

/** The height field's markup and keys, on whoever's state. */
export function HeightBoxes(props: HeightBoxesProps) {
  const { unitSystem, ids = APP_IDS, attention, error, invalid, cm, range, onCm, onCmBlur, feet, inches, onFeet, onInches, onPairLeave, onKeyDown, pill = true, onRefused } = props;
  const errorId = `${ids.cm}-error`;
  const labelId = `${ids.cm}-label`;
  const className = invalid ? 'error' : '';
  const described = error ? errorId : undefined;
  // A paste or drop is judged by the box it would leave, as given, untrimmed (Codex review 1871b R2): one digit
  // of feet, up to two of inches, or it is refused whole and handed on with that text.
  const whole = (part: 'feet' | 'inches') => onRefused && ((e: React.ClipboardEvent<HTMLInputElement> | React.DragEvent<HTMLInputElement>) => {
    const input = e.currentTarget, given = ('clipboardData' in e ? e.clipboardData : e.dataTransfer).getData('text');
    const next = input.value.slice(0, input.selectionStart ?? input.value.length) + given + input.value.slice(input.selectionEnd ?? input.value.length);
    if ((part === 'feet' ? /^\d$/ : /^\d{1,2}$/).test(asciiDigits(next))) return;
    e.preventDefault();
    onRefused(part, next);
  });
  const leavePair = (e: React.FocusEvent<HTMLInputElement>) => {
    if (![ids.feet, ids.inches].includes((e.relatedTarget as HTMLElement | null)?.id ?? '')) onPairLeave();
  };
  return (
    <div className={`health-field${attention ? ' field-attention' : ''}`}>
      <label id={labelId} htmlFor={pill || unitSystem === 'si' ? ids.cm : ids.feet}>
        {pill ? 'Height ' : `Height (${unitSystem === 'si' ? 'cm' : 'ft, in'})`}
        {pill && <button
          type="button"
          className="unit-toggle-pill"
          data-unit-control="all"
          onClick={(e) => e.preventDefault()} // the label's own click would focus the box; the switch is hooks/useUnits'
          title={`Switch to ${unitSystem === 'si' ? 'US (in, lbs, mg/dL)' : 'Metric (cm, kg, mmol/L)'}`}
        >
          {unitSystem === 'si' ? 'cm' : 'ft/in'}
        </button>}
      </label>
      {unitSystem === 'si' ? (
        <input
          type="number"
          id={ids.cm}
          onKeyDown={e => { blockBadNumericKeys(e); onKeyDown(e); }}
          onWheel={e => e.currentTarget.blur()}
          value={cm}
          onChange={e => { if (!refuseTypedNumber(e, cm)) onCm(e); }}
          onBlur={onCmBlur}
          placeholder=""
          min={range.min}
          max={range.max}
          aria-invalid={!!error || undefined}
          aria-describedby={described}
          className={className}
        />
      ) : (
        <div className="height-fieldset" role="group" aria-labelledby={labelId}>
          <input
            type="text"
            id={ids.feet}
            aria-label="Feet"
            inputMode="numeric"
            pattern="[0-9]*"
            value={feet}
            onChange={(e) => {
              const val = digits(e.target.value);
              onFeet(val);
              if (val.length === 1) focusById(ids.inches);
            }}
            placeholder=""
            maxLength={1}
            onPaste={whole('feet')}
            onDrop={whole('feet')}
            onBlur={leavePair}
            onKeyDown={onKeyDown}
            aria-invalid={!!error || undefined}
            aria-describedby={described}
            className={className}
          />
          <span className="height-unit">ft</span>
          <input
            type="text"
            id={ids.inches}
            aria-label="Inches"
            inputMode="numeric"
            pattern="[0-9]*"
            value={inches}
            onChange={(e) => onInches(digits(e.target.value))}
            placeholder=""
            maxLength={2}
            onPaste={whole('inches')}
            onDrop={whole('inches')}
            onBlur={leavePair}
            onKeyDown={onKeyDown}
            aria-invalid={!!error || undefined}
            aria-describedby={described}
            className={className}
          />
          <span className="height-unit">in</span>
        </div>
      )}
      {error && <span id={errorId} className="error-message">{error}</span>}
    </div>
  );
}

interface HeightFieldProps {
  form: FormKit;
  pair: HeightPair;
  unitSystem: UnitSystem;
  toDisplay: (field: string, siValue: number | undefined) => string;
  parseAndConvert: (field: string, value: string) => number | undefined;
  /** No weight typed or saved yet: a complete height moves on to the weight. */
  mayAdvanceToWeight: boolean;
  advanceToWeight: ReturnType<typeof useAutoAdvance>;
}

/** About you's height, on the form's state. */
export function HeightField(props: HeightFieldProps) {
  const { form, pair, unitSystem, toDisplay, parseAndConvert, mayAdvanceToWeight, advanceToWeight } = props;
  const { inputs, rawInputs, setRawInputs, errors, updateField, readable, unreadable, range, typeIn, settleOnEnter, rangeWait } = form;
  const { heightFeet, heightInches, typed } = pair;
  return (
    <HeightBoxes
      unitSystem={unitSystem}
      attention={!inputs.heightCm}
      error={unreadable.heightCm && unitSystem === 'si' ? 'Enter a number' : errors.heightCm}
      invalid={!!errors.heightCm}
      cm={rawInputs['heightCm'] !== undefined ? rawInputs['heightCm'] : toDisplay('heightCm', inputs.heightCm)}
      range={range('heightCm')}
      onCm={(e) => {
        const raw = e.target.value;
        setRawInputs(prev => ({ ...prev, heightCm: raw }));
        if (!readable('heightCm', e)) return;
        typeIn('heightCm', raw);
        updateField('heightCm', parseAndConvert('heightCm', raw));
        const heightNum = parseLocalisedNumber(raw);
        const heightRange = range('heightCm');
        // Plausible height → move on to weight.
        if (heightNum !== undefined && /^\d{2,3}$/.test(raw) && heightNum >= heightRange.min && heightNum <= heightRange.max && mayAdvanceToWeight) {
          advanceToWeight({
            ambiguous: /^\d{2}$/.test(raw) && heightNum * 10 <= heightRange.max,
            advance: () => focusById('weightKg'),
          });
        }
      }}
      onCmBlur={() => { rangeWait.settle(); if (!unreadable.heightCm) setRawInputs(prev => { const next = { ...prev }; delete next['heightCm']; return next; }); }}
      feet={heightFeet}
      inches={heightInches}
      onFeet={(val) => {
        typed(val, heightInches);
        rangeWait.typed('heightCm', `${val}/${heightInches}`, heightMayFit(val, heightInches, true));
        updateField('heightCm', typedHeightCm(val, heightInches));
        advanceToWeight(null); // a feet edit cancels the inches wait (US-02 AC6c)
      }}
      onInches={(val) => {
        typed(heightFeet, val);
        rangeWait.typed('heightCm', `${heightFeet}/${val}`, heightMayFit(heightFeet, val, false));
        updateField('heightCm', typedHeightCm(heightFeet, val));
        const inches = parseInt(val, 10) || 0;
        // Height complete → move on to weight (mirrors the cm
        // path). A lone '1' might still become 10/11, so wait it out;
        // anything else cancels the wait (US-02 AC6c).
        advanceToWeight(heightFeet !== '' && val !== '' && inches <= 11 && mayAdvanceToWeight ? {
          ambiguous: val === '1',
          advance: () => focusById('weightKg'),
        } : null);
      }}
      onPairLeave={rangeWait.settle}
      onKeyDown={settleOnEnter}
    />
  );
}
