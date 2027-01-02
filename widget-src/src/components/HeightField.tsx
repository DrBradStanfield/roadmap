import { useEffect, useReducer, useRef, useState } from 'react';
import { jumpToId, type FormKit } from './form-kit';
import { AFTER, heldBefore, leftover } from '../lib/after-jump';
import { lineBreaksAsSpaces, refuseTypedPast } from '../lib/blood-test-cell';
import type { useAutoAdvance } from '../lib/useAutoAdvance';
import { FITS, INCHES_OVER, partNumber } from '../widgets/boxes';
import { FIELD_METRIC_MAP } from '@roadmap/health-core/mappings';
import { ADVANCE_PAUSE_MS } from '@roadmap/health-core/bp-advance';
import { heightWeightCheck } from '@roadmap/health-core/height-weight-check';
import { type UnitSystem } from '@roadmap/health-core/units';
import { getDisplayRange, cmToFeetInches, feetInchesToCm } from '@roadmap/health-core/units-display';
import { ENTER_A_NUMBER } from '@roadmap/health-core/cell-input';
import { asciiDigits, parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { heightOffer, typedFeetInches } from '@roadmap/health-core/typed-profile';

export type HeightPairState =
  | { shows: 'height'; feet: string; inches: string }
  | { shows: 'typed'; feet: string; inches: string; cm: number | undefined };

export type HeightPairEvent =
  | { type: 'typed'; feet: string; inches: string }
  | { type: 'height'; heightCm: number | undefined; unitSystem: UnitSystem; erased?: boolean };

export const typedHeightCm = (feet: string, inches: string): number | undefined => {
  const typed = pairRefused(feet, inches) ? null : typedFeetInches(partNumber('feet', feet)!, partNumber('inches', inches)!);
  return typed ? feetInchesToCm(typed.feet, typed.inches) : undefined;
};

const EMPTY: HeightPairState = { shows: 'height', feet: '', inches: '' };

const showing = (state: HeightPairState, feet: string, inches: string): HeightPairState =>
  state.shows === 'height' && state.feet === feet && state.inches === inches ? state : { shows: 'height', feet, inches };

export function transition(state: HeightPairState, event: HeightPairEvent): HeightPairState {
  if (event.type === 'typed') return { shows: 'typed', feet: event.feet, inches: event.inches, cm: typedHeightCm(event.feet, event.inches) };
  const { heightCm, unitSystem, erased } = event;
  // Refused text, or inches alone, stays with its message, whatever height comes in.
  if (state.shows === 'typed' && (pairRefused(state.feet, state.inches) || (state.feet === '' && state.inches !== '')) && unitSystem !== 'si' && !erased) return state;
  // Clear the pair on erase so typing the same height again saves.
  if (unitSystem === 'si' || heightCm === undefined) return showing(state, '', '');
  if (state.shows === 'typed' && state.cm === heightCm) return state;
  const { feet, inches } = cmToFeetInches(heightCm);
  return showing(state, String(feet), String(inches));
}

// Keep this above the row so typing survives closing it and leaving onboarding.
export function useHeightPair(heightCm: number | undefined, unitSystem: UnitSystem, erase?: string) {
  const [pair, send] = useReducer(transition, EMPTY);
  const under = useRef(erase);
  useEffect(() => {
    send({ type: 'height', heightCm, unitSystem, erased: under.current !== erase });
    under.current = erase;
  }, [heightCm, unitSystem, erase]);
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

const pairRefused = (feet: string, inches: string) => partNumber('feet', feet) === null || partNumber('inches', inches) === null;
const refusal = (feet: string, inches: string) => (!pairRefused(feet, inches) ? undefined : partNumber('feet', feet) !== null && /^\d\d$/.test(inches) ? INCHES_OVER : ENTER_A_NUMBER);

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
  onCm: (text: string, moves: boolean) => void;
  onCmBlur: () => void;
  feet: string;
  inches: string;
  onFeet: (value: string) => void;
  /** `moves` false: digits taken back or put back, so the focus stays. */
  onInches: (value: string, moves?: boolean) => void;
  // Fires only when focus leaves both boxes.
  onPairLeave: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  pill?: boolean;
  // Text that is not whole digits that fit, untrimmed. It stays in the box and is never read as a number.
  onRefused: (part: 'feet' | 'inches', text: string) => void;
}

/** Digits taken back put nothing in, so the focus stays. */
const putsIn = (e: React.FormEvent<HTMLInputElement>) => !/^(delete|history)/.test((e.nativeEvent as InputEvent).inputType);

export function HeightBoxes(props: HeightBoxesProps) {
  const { unitSystem, ids = APP_IDS, attention, error, invalid, cm, onCm, onCmBlur, feet, inches, onFeet, onInches, onPairLeave, onKeyDown, pill = true, onRefused } = props;
  const errorId = `${ids.cm}-error`;
  const labelId = `${ids.cm}-label`;
  const className = invalid ? 'error' : '';
  const described = error ? errorId : undefined;
  const enter = (part: 'feet' | 'inches', text: string, putIn = true) => {
    // Arabic-Indic digits count as their ASCII twins, as on the iPhone.
    const val = asciiDigits(text);
    if (partNumber(part, val) === null) { onRefused(part, text); return; }
    if (part === 'inches') { onInches(val, putIn); return; }
    onFeet(val);
    // The one rule for moving on: something was put in (in every box), and the feet then hold one digit and nothing else.
    if (putIn && val.length === 1) jumpToId(ids.inches, AFTER.feet);
  };
  // No maxLength: cut back by the browser, "5less" would be a 5 again. Called from onInput too: the same digit typed again is no change to React.
  const typeFeet = (e: React.FormEvent<HTMLInputElement>) => enter('feet', e.currentTarget.value, putsIn(e));
  const whole = (part: 'feet' | 'inches') => (e: React.ClipboardEvent<HTMLInputElement> | React.DragEvent<HTMLInputElement>) => {
    const input = e.currentTarget, given = ('clipboardData' in e ? e.clipboardData : e.dataTransfer).getData('text');
    const next = lineBreaksAsSpaces(input.value.slice(0, input.selectionStart ?? input.value.length) + given + input.value.slice(input.selectionEnd ?? input.value.length));
    if (next !== '' && FITS[part].test(asciiDigits(next))) return;
    e.preventDefault();
    const own = partNumber(part, next) ?? next;
    enter(part, own === next.trim() ? next : own);
  };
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
          // A number input cuts pasted words down to their number.
          type="text"
          inputMode="decimal"
          id={ids.cm}
          onKeyDown={onKeyDown}
          onBeforeInput={refuseTypedPast('value')}
          value={cm}
          onChange={e => onCm(e.target.value, putsIn(e))}
          onBlur={onCmBlur}
          placeholder=""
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
            onChange={typeFeet}
            onInput={(e) => { if (feet !== '' && e.currentTarget.value === feet) typeFeet(e); }}
            placeholder=""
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
            onChange={(e) => {
              const { target } = e, left = leftover(target.value);
              // Only 5' or 5 ft is 5 ft 0. After "5 ", "5-" or "5f" the inches stay, selected for the next digit.
              if (left && !/['‘’′]|ft|feet/i.test(left)) { target.value = inches; target.select(); } else enter('inches', left ? '' : target.value, putsIn(e));
            }}
            placeholder=""
            onPaste={whole('inches')}
            onDrop={whole('inches')}
            onBlur={leavePair}
            onKeyDown={(e) => {
              // Behind 5', Backspace or undo takes back what emptied or replaced the inches: the old ones come back.
              if (!heldBefore() || heldBefore() === inches || !((e.key === 'Backspace' && inches === '') || (/^z$/i.test(e.key) && (e.metaKey || e.ctrlKey)))) return onKeyDown(e);
              e.preventDefault();
              onInches(e.currentTarget.value = heldBefore(), false);
              jumpToId(ids.inches, AFTER.feet);
            }}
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

// US-02 AC28. The line moves what is below it, so it comes and goes only between presses. It shows 800 ms after a
// number last changed, or on Enter, never on leaving a box. Numbers that are there at the start ask at once.
// The words go in after the empty line is drawn, so a screen reader says them once.
export function HeightWeightCheck({ heightCm, weightKg }: { heightCm?: number; weightKg?: number }) {
  const [said, setSaid] = useState('');
  const opening = useRef(true);
  // No press is down after this time. A finger's click follows its pointerup. Not :active: Chromium sets none for a finger.
  const freeAt = useRef(0);
  useEffect(() => {
    const onPress = (e: Event) => { freeAt.current = e.type === 'pointerdown' ? Infinity : Date.now() + 100; };
    const events = ['pointerdown', 'pointerup', 'pointercancel', 'contextmenu', 'dragend']; // a menu or a dragged link can swallow the pointerup
    for (const type of events) document.addEventListener(type, onPress, true);
    return () => { for (const type of events) document.removeEventListener(type, onPress, true); };
  }, []);
  useEffect(() => {
    const question = heightWeightCheck(heightCm, weightKg) ?? '';
    let timer: number | undefined;
    const say = () => {
      window.clearTimeout(timer);
      if (Date.now() < freeAt.current) timer = window.setTimeout(say, 50);
      else setSaid(question);
    };
    const onEnter = (e: KeyboardEvent) => { if (e.key === 'Enter') say(); };
    if (question && !opening.current) timer = window.setTimeout(say, ADVANCE_PAUSE_MS);
    else say();
    opening.current = false;
    document.addEventListener('keydown', onEnter);
    return () => { window.clearTimeout(timer); document.removeEventListener('keydown', onEnter); };
  }, [heightCm, weightKg]);
  return <p className="height-weight-check" aria-live="polite">{said}</p>;
}

interface HeightFieldProps {
  form: FormKit;
  pair: HeightPair;
  unitSystem: UnitSystem;
  /** The erase the page shows. */
  erase?: string;
  toDisplay: (field: string, siValue: number | undefined) => string;
  toStored: (field: string, number: number | undefined) => number | undefined;
  // No weight typed or saved yet.
  mayAdvanceToWeight: boolean;
  advanceToWeight: ReturnType<typeof useAutoAdvance>;
}

export function HeightField(props: HeightFieldProps) {
  const { form, pair, unitSystem, erase, toDisplay, toStored, mayAdvanceToWeight, advanceToWeight } = props;
  const { inputs, rawInputs, setRawInputs, errors, updateField, read, unreadable, range, typeIn, settleOnEnter, rangeWait } = form;
  const { heightFeet, heightInches, typed } = pair;
  // The height before this typing, and the last one it sent. Leaving the boxes ends it. An erased height never comes back.
  const typing = useRef<{ before?: number; sent?: number; erase?: string } | null>(null);
  const beforeTyping = () => {
    const t = typing.current;
    return t && t.erase === erase && t.sent === inputs.heightCm ? t.before : inputs.heightCm;
  };
  const sendHeight = (cm: number | undefined) => {
    typing.current = { before: beforeTyping(), sent: cm, erase };
    updateField('heightCm', cm);
  };
  // Each number saves as it is typed: "170 or less" takes its 170 back.
  const takeBack = () => {
    const height = beforeTyping();
    typing.current = null;
    if (height !== inputs.heightCm) updateField('heightCm', height);
  };
  const enterPair = (feet: string, inches: string, inFeet: boolean) => {
    typed(feet, inches);
    if (pairRefused(feet, inches)) return false;
    rangeWait.typed('heightCm', `${feet}/${inches}`, heightMayFit(feet, inches, inFeet));
    const cm = typedHeightCm(feet, inches), before = beforeTyping(), shown = before && cmToFeetInches(before);
    // The height the boxes showed before, typed again, is that exact height: 179 cm shows as 5 ft 10 and stays 179.
    sendHeight(shown && cm === feetInchesToCm(shown.feet, shown.inches) ? before : cm);
    return true;
  };
  const draft = rawInputs.heightCm;
  const reading = unitSystem === 'si' && draft ? heightOffer(draft) : null;
  const offer = reading && inputs.heightCm === toStored('heightCm', parseLocalisedNumber(draft!)) ? reading : null;
  const enterCm = (raw: string, number: number | undefined) => {
    typeIn('heightCm', raw);
    // 178 typed is 178. A mark put beside the 178 that 177.8 shows as is no new number.
    if (unreadable.heightCm || number !== parseLocalisedNumber(draft ?? toDisplay('heightCm', inputs.heightCm))) sendHeight(toStored('heightCm', number));
  };
  return (
    <HeightBoxes
      unitSystem={unitSystem}
      attention={!inputs.heightCm}
      error={unitSystem === 'si' ? unreadable.heightCm || errors.heightCm : refusal(heightFeet, heightInches) ?? errors.heightCm ?? (heightFeet === '' && heightInches !== '' && !(inputs.heightCm! < 30.48) ? ENTER_A_NUMBER : undefined)}
      invalid={!!errors.heightCm}
      cm={draft !== undefined && !(reading && !offer) ? draft : toDisplay('heightCm', inputs.heightCm)}
      offer={offer && <button type="button" className="md-history-correct" style={{ textAlign: 'left' }} onClick={(e) => {
        e.currentTarget.parentElement?.querySelector('input')?.focus();
        setRawInputs(prev => ({ ...prev, heightCm: offer.cm }));
        enterCm(offer.cm, Number(offer.cm));
      }}>{offer.question}</button>}
      onCm={(raw, moves) => {
        setRawInputs(prev => ({ ...prev, heightCm: raw }));
        const { number: heightNum, refused } = read('heightCm', raw);
        if (refused) { takeBack(); return; }
        enterCm(raw, heightNum);
        const heightRange = range('heightCm');
        if (moves && heightNum !== undefined && /^\d{2,3}$/.test(raw) && heightNum >= heightRange.min && heightNum <= heightRange.max && mayAdvanceToWeight) {
          advanceToWeight({
            ambiguous: /^\d{2}$/.test(raw) && heightNum * 10 <= heightRange.max,
            advance: () => jumpToId('weightKg', AFTER.cm),
          });
        }
      }}
      onCmBlur={() => { rangeWait.settle(); typing.current = null; if (!offer && !unreadable.heightCm) setRawInputs(prev => { const next = { ...prev }; delete next['heightCm']; return next; }); }}
      feet={heightFeet}
      inches={heightInches}
      onRefused={(part, text) => {
        typed(part === 'feet' ? text : heightFeet, part === 'inches' ? text : heightInches);
        advanceToWeight(null);
        takeBack();
      }}
      onFeet={(val) => {
        advanceToWeight(null);
        // Inches alone are no height: the one before comes back.
        if (val === '' && heightInches !== '') { typed(val, heightInches); takeBack(); } else enterPair(val, heightInches, true);
      }}
      onInches={(val, moves = true) => advanceToWeight(enterPair(heightFeet, val, false) && moves && heightFeet !== '' && val !== '' && mayAdvanceToWeight
        ? { ambiguous: /^\D*1$/.test(val), advance: () => jumpToId('weightKg', AFTER.inches) } : null)}
      onPairLeave={() => { rangeWait.settle(); typing.current = null; }}
      onKeyDown={settleOnEnter}
    />
  );
}
