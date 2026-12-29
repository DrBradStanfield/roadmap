import { useEffect, useReducer } from 'react';
import { focusById, type FormKit } from './form-kit';
import { refuseTypedNumber, blockBadNumericKeys } from '../lib/blood-test-cell';
import type { useAutoAdvance } from '../lib/useAutoAdvance';
import { FIELD_METRIC_MAP } from '@roadmap/health-core/mappings';
import { type UnitSystem } from '@roadmap/health-core/units';
import { getDisplayRange, cmToFeetInches, feetInchesToCm } from '@roadmap/health-core/units-display';
import { asciiDigits, parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { heightOffer, typedFeetInches } from '@roadmap/health-core/typed-profile';

export type HeightPairState =
  | { shows: 'height'; feet: string; inches: string }
  | { shows: 'typed'; feet: string; inches: string; cm: number | undefined };

export type HeightPairEvent =
  | { type: 'typed'; feet: string; inches: string }
  | { type: 'height'; heightCm: number | undefined; unitSystem: UnitSystem };

export const typedHeightCm = (feet: string, inches: string): number | undefined => {
  const typed = typedFeetInches(feet, inches);
  return typed ? feetInchesToCm(typed.feet, typed.inches) : undefined;
};

const EMPTY: HeightPairState = { shows: 'height', feet: '', inches: '' };

const showing = (state: HeightPairState, feet: string, inches: string): HeightPairState =>
  state.shows === 'height' && state.feet === feet && state.inches === inches ? state : { shows: 'height', feet, inches };

export function transition(state: HeightPairState, event: HeightPairEvent): HeightPairState {
  if (event.type === 'typed') return { shows: 'typed', feet: event.feet, inches: event.inches, cm: typedHeightCm(event.feet, event.inches) };
  const { heightCm, unitSystem } = event;
  // Clear the pair on erase so typing the same height again saves.
  if (unitSystem === 'si' || heightCm === undefined) return showing(state, '', '');
  if (state.shows === 'typed' && state.cm === heightCm) return state;
  const { feet, inches } = cmToFeetInches(heightCm);
  return showing(state, String(feet), String(inches));
}

// Keep this above the row so typing survives closing it and leaving onboarding.
export function useHeightPair(heightCm: number | undefined, unitSystem: UnitSystem) {
  const [pair, send] = useReducer(transition, EMPTY);
  useEffect(() => { send({ type: 'height', heightCm, unitSystem }); }, [heightCm, unitSystem]);
  return { heightFeet: pair.feet, heightInches: pair.inches, typed: (feet: string, inches: string) => send({ type: 'typed', feet, inches }) };
}

type HeightPair = ReturnType<typeof useHeightPair>;

const heightMayFit = (feet: string, inches: string, inFeet: boolean) => {
  const { min, max } = getDisplayRange(FIELD_METRIC_MAP.heightCm!, 'si');
  const choices = inFeet || inches === '' ? [...Array(12).keys()] : inches === '1' ? [1, 10, 11] : [parseInt(inches, 10) || 0];
  return choices.some(i => { const cm = feetInchesToCm(parseInt(feet, 10) || 0, i); return cm >= min && cm <= max; });
};

/** Pass distinct ids per widget block so two blocks never share DOM ids. */
export interface HeightIds { cm: string; feet: string; inches: string }
const APP_IDS: HeightIds = { cm: 'heightCm', feet: 'heightFeet', inches: 'heightInches' };

// Arabic-Indic digits count as their ASCII twins, as on the iPhone.
const digits = (text: string) => asciiDigits(text).replace(/[^0-9]/g, '');

export interface HeightBoxesProps {
  unitSystem: UnitSystem;
  ids?: HeightIds;
  /** True when unanswered. */
  attention: boolean;
  error?: string;
  /** Adds the error class. Widgets pass false and style [aria-invalid] so no class varies with an entry. */
  invalid: boolean;
  cm: string;
  offer?: React.ReactNode;
  range: { min: number; max: number };
  onCm: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onCmBlur: () => void;
  feet: string;
  inches: string;
  onFeet: (value: string) => void;
  onInches: (value: string) => void;
  // Fires only when focus leaves both boxes.
  onPairLeave: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  pill?: boolean;
  // With this handler, refuse invalid pastes and drops whole. Pass the untrimmed text they would leave.
  // Without it, the boxes keep digits only.
  onRefused?: (part: 'feet' | 'inches', text: string) => void;
}

export function HeightBoxes(props: HeightBoxesProps) {
  const { unitSystem, ids = APP_IDS, attention, error, invalid, cm, range, onCm, onCmBlur, feet, inches, onFeet, onInches, onPairLeave, onKeyDown, pill = true, onRefused } = props;
  const errorId = `${ids.cm}-error`;
  const labelId = `${ids.cm}-label`;
  const className = invalid ? 'error' : '';
  const described = error ? errorId : undefined;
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
          onClick={(e) => e.preventDefault()} // The label click would focus the box.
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
      {props.offer}
    </div>
  );
}

interface HeightFieldProps {
  form: FormKit;
  pair: HeightPair;
  unitSystem: UnitSystem;
  toDisplay: (field: string, siValue: number | undefined) => string;
  parseAndConvert: (field: string, value: string) => number | undefined;
  // No weight typed or saved yet.
  mayAdvanceToWeight: boolean;
  advanceToWeight: ReturnType<typeof useAutoAdvance>;
}

export function HeightField(props: HeightFieldProps) {
  const { form, pair, unitSystem, toDisplay, parseAndConvert, mayAdvanceToWeight, advanceToWeight } = props;
  const { inputs, rawInputs, setRawInputs, errors, updateField, readable, unreadable, range, typeIn, settleOnEnter, rangeWait } = form;
  const { heightFeet, heightInches, typed } = pair;
  const draft = rawInputs.heightCm;
  const reading = unitSystem === 'si' && draft ? heightOffer(draft) : null;
  const offer = reading && inputs.heightCm === parseAndConvert('heightCm', draft!) ? reading : null;
  const enterCm = (raw: string) => {
    typeIn('heightCm', raw);
    updateField('heightCm', parseAndConvert('heightCm', raw));
  };
  return (
    <HeightBoxes
      unitSystem={unitSystem}
      attention={!inputs.heightCm}
      error={unreadable.heightCm && unitSystem === 'si' ? 'Enter a number' : errors.heightCm}
      invalid={!!errors.heightCm}
      cm={draft !== undefined && !(reading && !offer) ? draft : toDisplay('heightCm', inputs.heightCm)}
      offer={offer && <button type="button" className="md-history-correct" style={{ textAlign: 'left' }} onClick={(e) => {
        e.currentTarget.parentElement?.querySelector('input')?.focus();
        setRawInputs(prev => ({ ...prev, heightCm: offer.cm }));
        enterCm(offer.cm);
      }}>{offer.question}</button>}
      range={range('heightCm')}
      onCm={(e) => {
        const raw = e.target.value;
        setRawInputs(prev => ({ ...prev, heightCm: raw }));
        if (!readable('heightCm', e)) return;
        enterCm(raw);
        const heightNum = parseLocalisedNumber(raw);
        const heightRange = range('heightCm');
        if (heightNum !== undefined && /^\d{2,3}$/.test(raw) && heightNum >= heightRange.min && heightNum <= heightRange.max && mayAdvanceToWeight) {
          advanceToWeight({
            ambiguous: /^\d{2}$/.test(raw) && heightNum * 10 <= heightRange.max,
            advance: () => focusById('weightKg'),
          });
        }
      }}
      onCmBlur={() => { rangeWait.settle(); if (!offer && !unreadable.heightCm) setRawInputs(prev => { const next = { ...prev }; delete next['heightCm']; return next; }); }}
      feet={heightFeet}
      inches={heightInches}
      onFeet={(val) => {
        typed(val, heightInches);
        rangeWait.typed('heightCm', `${val}/${heightInches}`, heightMayFit(val, heightInches, true));
        updateField('heightCm', typedHeightCm(val, heightInches));
        advanceToWeight(null);
      }}
      onInches={(val) => {
        typed(heightFeet, val);
        rangeWait.typed('heightCm', `${heightFeet}/${val}`, heightMayFit(heightFeet, val, false));
        updateField('heightCm', typedHeightCm(heightFeet, val));
        const inches = parseInt(val, 10) || 0;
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
