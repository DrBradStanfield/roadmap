// US-21 phase 2 — manual "+ Add a blood test" beneath the additional-lab
// groups. Catalogue tests save under their STABLE key with the canonical
// unit fixed (AC3/AC4); "Other" takes a free-form name + unit. Store-side
// dedup (one active value per test per day) is surfaced, not silent, and the
// value already there can be replaced: a correction through the same door as
// the cell editor, never a second row (AC13). A core test's name writes its
// core value (US-66 AC6), so a held day finds the core row and a refused
// number reads as the matrix says it.

import { useEffect, useReducer, useState, type MutableRefObject } from 'react';
import { canonicalToReported } from '@roadmap/health-core/units-reported';
import { commaQuestion, parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { displayLabUnit, LAB_CATALOG, LAB_GROUPS, labNameForUnit, resolveLabCatalogEntry } from '@roadmap/health-core/lab-catalog';
import { inputRangeFault } from '@roadmap/health-core/validation';
import { cellLabel, labRangeMessage } from '@roadmap/health-core/cell-unit';
import { localDay } from '@roadmap/health-core/merge';
import { savedLabText } from '@roadmap/health-core/lab-series';
import { slotKey } from '@roadmap/health-core/record-edit-rules';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { Comparator } from '@roadmap/health-core/lab-limits';
import { bloodTestKeyOf, coreStored } from '@roadmap/health-core/blood-tests';
import { UnitChip } from './UnitChip';
import { SAVE_ERRORS, saveErrorText } from './MatrixSavedCells';
import { addLabValue, getEraseIdentity, getShownErase } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { activeRowIndex, slotOf, type CorrectFn, type Refused, type SaveTask } from '../lib/matrix-save';
import type { ApiLabValue } from '../lib/api-types';

/** A saved value the form names: `value` in the unit typed, `stored` in the unit the row keeps. */
interface Held { id: string; slot: string; value: number; unit: string; stored: number; comparator?: Comparator }

/** The iPhone's words for the same refusal (ios/engine/my-data.ts addSeriesValue). */
const CORE_ON_LAB_PAGE = 'Add this test from its row in Blood tests.';

/** A form opened on a record the screen no longer shows: it closes, and says so (US-16 AC2d). */
export const RECORD_CHANGED = 'Not saved: your record changed since you opened this form.';

/** The name typed under "Other" counts only while Other is chosen: "Choose a test…" names no test, so nothing saves (US-21 AC2). */
const otherName = (testKey: string, customName: string) => (testKey === 'custom' ? customName.trim() : '');

const TRY_AGAIN = 'Could not save — please try again.';

/**
 * The form's mode (US-21 AC27). `form` names one opening of the form; `openAt` is the erase the
 * screen showed as it opened, which the save carries, so an erase shown since refuses it
 * (US-16 AC2d); `held` is the saved value a Replace would correct. A save's answer names the
 * opening it belongs to, so one that lands after Cancel, or in a form opened since, changes nothing.
 */
interface Opened { form: symbol; openAt: string; notice: string | null; held: Held | null }
export type AddMode =
  | { kind: 'closed'; notice: string | null }
  | ({ kind: 'open' } & Opened)
  | ({ kind: 'saving' } & Opened);
export type AddEvent =
  | { type: 'open'; form: symbol; openAt: string }
  | { type: 'edit' }                     // any change to the form withdraws the notice and the offer
  | { type: 'refuse'; notice: string; held?: Held }   // refused before any write
  | { type: 'save' }                     // a new value: the old notice goes
  | { type: 'replace' }                  // a correction: the offer stays named while it writes
  | { type: 'failed'; form: symbol; notice: string; held?: Held | null }
  | { type: 'saved'; form: symbol }
  | { type: 'recordChanged'; form: symbol }
  | { type: 'cancel' };

export function addTransition(state: AddMode, event: AddEvent): AddMode {
  switch (event.type) {
    case 'open': return state.kind === 'closed' ? { kind: 'open', form: event.form, openAt: event.openAt, notice: null, held: null } : state;
    case 'cancel': return state.kind === 'closed' ? state : { kind: 'closed', notice: null };
    case 'edit': return state.kind === 'closed' ? state : { ...state, notice: null, held: null };
    case 'refuse': return state.kind === 'open' ? { ...state, notice: event.notice, held: event.held ?? null } : state;
    case 'save': return state.kind === 'open' ? { ...state, kind: 'saving', notice: null, held: null } : state;
    case 'replace': return state.kind === 'open' ? { ...state, kind: 'saving' } : state;
  }
  if (state.kind !== 'saving' || state.form !== event.form) return state;
  if (event.type === 'saved') return { kind: 'closed', notice: null };
  if (event.type === 'recordChanged') return { kind: 'closed', notice: RECORD_CHANGED };
  // A refused add may name a value to replace; a refused Replace keeps the one it named, unless
  // the answer drops it (null).
  return { ...state, kind: 'open', notice: event.notice, held: event.held === undefined ? state.held : event.held };
}

/** The longitudinal writer is supplied only when planRows offers PSA. */
type SavePsa = (tasks: SaveTask[], erase: string) => Promise<Refused>;

export function AddLabTest({ savePsa, onAdded, labValues = [], coreValues = [], onCorrect, preset, dirtyRef }: {
  savePsa?: SavePsa;
  onAdded: () => void;
  /** The saved values, to name the one a duplicate collides with. */
  labValues?: ApiLabValue[];
  /** The saved core blood values, which a core test's name collides with (US-66 AC6). */
  coreValues?: ApiMeasurement[];
  /** The cell editor's correction: present = Replace is offered. */
  onCorrect?: CorrectFn;
  /** One test, fixed: a phone value page's Add (US-62 AC10). The test is
   *  not chosen, and the form adds a value to it under the same rules. */
  preset?: { metricName: string; unit: string };
  /** Set while the form holds a typed value not yet saved (a value page asks before leaving it). */
  dirtyRef?: MutableRefObject<boolean>;
}) {
  // A count page whose rows are in % adds to the share's test (US-21 AC28): the form shows and keys that test.
  const presetName = preset && labNameForUnit(preset.metricName, preset.unit);
  const presetKey = presetName && (LAB_CATALOG.some(e => e.key === presetName) ? presetName : 'custom');
  const [mode, send] = useReducer(addTransition, { kind: 'closed', notice: null });
  const [testKey, setTestKey] = useState(presetKey ?? ''); // catalogue key | 'custom' | ''
  const [customName, setCustomName] = useState(presetKey === 'custom' ? preset!.metricName : '');
  const [customUnit, setCustomUnit] = useState(presetKey === 'custom' ? preset!.unit : '');
  const [valueStr, setValueStr] = useState('');
  const [date, setDate] = useState(() => localDay(new Date()));
  if (dirtyRef) dirtyRef.current = mode.kind !== 'closed' && valueStr.trim() !== '';
  useEffect(() => () => { if (dirtyRef) dirtyRef.current = false; }, []);

  // Every open starts from an empty form.
  const open = () => {
    setTestKey(presetKey ?? '');
    setCustomName(presetKey === 'custom' ? preset!.metricName : '');
    setCustomUnit(presetKey === 'custom' ? preset!.unit : '');
    setValueStr('');
    setDate(localDay(new Date()));
    send({ type: 'open', form: Symbol('add-form'), openAt: getShownErase() });
  };

  if (mode.kind === 'closed') {
    return (<>
      <button type="button" className="alr-add-btn" onClick={open}>
        {preset ? '+ Add a value' : '+ Add a blood test'}
      </button>
      {mode.notice && <div className="alr-add-notice" role="alert">{mode.notice}</div>}
    </>);
  }
  const { form, openAt, notice, held } = mode;

  const psa = testKey === 'psa' && savePsa;
  const entry = LAB_CATALOG.find(e => e.key === testKey);
  // A catalogued test has no input range, only the record's typing-mistake bounds checked on save
  // (US-21 AC26), so "1,050" is always asked about (US-02 AC7).
  const value = parseLocalisedNumber(valueStr);
  const question = commaQuestion(valueStr);
  // An "Other test" typed as a count's name in % is the share's test, as the record files it (US-21 AC28).
  const metricName = psa ? 'psa' : entry ? entry.key : labNameForUnit(otherName(testKey, customName), customUnit.trim());
  const unit = psa ? cellLabel('psa', 'si') : entry ? entry.unit : customUnit.trim();
  // As health-core's writer reads the name: a core test's is its core slot, the value converted (US-66 AC6).
  const core = bloodTestKeyOf(metricName);
  const slot = core ? slotKey('measurement', core, date) : slotKey('lab', metricName, date);
  const stored = core && value !== undefined ? coreStored(core, value, unit)?.value : value;
  // parseLocalisedNumber only returns finite numbers or undefined. The date
  // guard also blocks future dates typed past the input's max (ISO strings
  // compare lexicographically).
  const canSave = mode.kind === 'open' && !!metricName && !!date && date <= localDay(new Date()) &&
    value !== undefined && value >= 0;

  const clearNotice = () => send({ type: 'edit' });

  // The typed test's catalogue entry, as the record's lab add resolves it (addLabValue): an "Other
  // test" the catalogue knows ("Ferritin" in ng/mL) is its catalogue test, in its units.
  const known = entry ?? resolveLabCatalogEntry(metricName);
  /** A saved value as the form names it: "45 µg/L", "< 5 µg/L" (US-12 AC20). */
  const labelOf = (v: Held) => `${savedLabText(v.value, v.comparator)} ${displayLabUnit(v.unit, known)}`;
  /** The saved value is the one the form describes: this test, this day, this unit. */
  const describes = (v: Held) => v.slot === slot && displayLabUnit(v.unit, known) === displayLabUnit(unit, known);

  /** The saved value the record offers to replace: a core value shown in the unit typed. */
  const heldOf = (id: string): Held | undefined => {
    if (!core) {
      const v = labValues.find(v => v.id === id);
      return v && { id, slot, value: v.value, unit: v.unit, stored: v.value, comparator: v.comparator };
    }
    const m = coreValues.find(m => m.id === id);
    const shown = m && canonicalToReported(core, m.value, unit);
    return m && shown != null ? { id, slot, value: shown, unit, stored: m.value, comparator: m.comparator } : undefined;
  };

  // Any change to the form withdraws the offer (clearNotice); Replace still
  // checks, just before it writes, that the form describes the value it names.
  const replace = async (there: Held) => {
    if (mode.kind !== 'open') return;
    if (!describes(there)) { clearNotice(); return; }
    send({ type: 'replace' });
    try {
      const status = await onCorrect!(there.id, stored!, openAt);
      if (status === 'ok') send({ type: 'saved', form });
      else if (openAt !== getEraseIdentity()) send({ type: 'recordChanged', form });
      // The value it names changed on another device: the offer goes, as the cell editor closes (US-21 AC13a).
      else send({ type: 'failed', form, notice: saveErrorText(status), held: status === 'changed' ? null : undefined });
    } catch {
      send({ type: 'failed', form, notice: TRY_AGAIN });
    }
  };

  const save = async () => {
    if (!canSave) return;
    // A value page for a kept-apart row named like a core test (an old "creatinine" may be urine,
    // US-12 AC11): the add would write the core value, which this page never shows (US-66 AC5).
    if (preset && core) { send({ type: 'refuse', notice: CORE_ON_LAB_PAGE }); return; }
    if (psa) {
      const fault = inputRangeFault('psa', value);
      if (fault) { send({ type: 'refuse', notice: fault }); return; }
      const there = activeRowIndex(coreValues).get(slotOf(date, 'psa'));
      if (there && !held) {
        const existing = heldOf(there.id);
        send({ type: 'refuse', notice: `That test already has ${existing ? labelOf(existing) : 'a value'} for that date.`, held: existing });
        return;
      }
    }
    send({ type: held ? 'replace' : 'save' });
    try {
      if (psa) {
        const refused = await psa([{ date, unit: 'si', values: { psa: value! }, expected: { psa: held?.id ?? null } }], openAt);
        const status = refused.get(slotOf(date, 'psa'));
        if (!status) {
          if (!held) trackProductEvent('lab_row_added');
          send({ type: 'saved', form });
        } else if (openAt !== getEraseIdentity()) send({ type: 'recordChanged', form });
        else send({ type: 'failed', form, notice: saveErrorText(status), held: status === 'changed' ? null : undefined });
        return;
      }
      // health-core's one lab add (US-25 AC25): it files the test, refuses a unit the catalogue does
      // not take in the upload summary's words (US-21 AC15), and names a held value on that day.
      // A value page adds to its own series, whatever its name or unit (US-25 AC25).
      // The page's own name, so the record finds its series (a legacy count series in % adds under the share).
      const result = await addLabValue({ metricName: preset ? preset.metricName : metricName, unit, value: value!, day: date, ...(preset ? { existingSeries: true } : null) }, openAt);
      if (!result && openAt !== getEraseIdentity()) { // the record moved to another erase since the form opened
        send({ type: 'recordChanged', form });
      } else if (!result) {
        send({ type: 'failed', form, notice: TRY_AGAIN });
      } else if (result.ok) {
        trackProductEvent('lab_row_added');
        send({ type: 'saved', form });
        onAdded(); // the value is saved even when the form closed meanwhile: the page re-reads
      } else if (result.bound) {
        // A core value out of range reads as the matrix says it, in the unit typed (US-66 AC6).
        send({ type: 'failed', form, notice: (core && labRangeMessage(core, unit, result.bound)) || SAVE_ERRORS.invalid });
      } else {
        // A held value in the same unit holding another number: offer to replace it (US-21 AC13).
        const there = result.existingId ? heldOf(result.existingId) : undefined;
        send({ type: 'failed', form, notice: result.message, held: onCorrect ? there : undefined });
      }
    } catch {
      send({ type: 'failed', form, notice: TRY_AGAIN });
    }
  };

  const dayField = (
    <label className="md-add-field alr-day">Day of the test
      <input
        className="alr-add-input alr-add-date"
        type="date"
        value={date}
        max={localDay(new Date())}
        onChange={e => { setDate(e.target.value); clearNotice(); }}
      />
    </label>
  );
  return (
    <div className="alr-add-form">
      <div className="alr-add-fields">
        {!preset && <label className="md-add-field">Blood test
          <select
            className="alr-add-select"
            value={testKey}
            onChange={e => { setTestKey(e.target.value); clearNotice(); }}
          >
            <option value="">Choose a test…</option>
            {savePsa && <option value="psa">PSA</option>}
            {LAB_GROUPS.map(g => (
              <optgroup key={g.id} label={g.label}>
                {LAB_CATALOG.filter(e => e.group === g.id).map(e => (
                  <option key={e.key} value={e.key}>{e.label}</option>
                ))}
              </optgroup>
            ))}
            <option value="custom">Other test…</option>
          </select>
        </label>}
        {testKey === 'custom' && !preset && (
          <input
            aria-label="Test name"
            className="alr-add-input alr-add-name"
            type="text"
            placeholder="Test name"
            value={customName}
            onChange={e => { setCustomName(e.target.value); clearNotice(); }}
          />
        )}
        <label className="md-add-field">Result
          <input
            className="alr-add-input alr-add-value"
            type="text"
            inputMode="decimal"
            value={valueStr}
            onChange={e => { setValueStr(e.target.value); clearNotice(); }}
          />
        </label>
        {entry || psa
          ? <UnitChip label={unit} title="Recorded in this unit"/>
          : testKey === 'custom' && (preset ? <UnitChip label={customUnit} title="Recorded in this unit"/> :
              <input
                aria-label="Unit"
                className="alr-add-input alr-add-unit"
                type="text"
                placeholder="Unit"
                value={customUnit}
                onChange={e => { setCustomUnit(e.target.value); clearNotice(); }}
              />
            )}
        {dayField}
      </div>
      {/* A refusal is an alert (US-21 AC27a); the comma question asked while typing is not. */}
      {(notice ?? question) && <div className="alr-add-notice" role={notice ? 'alert' : undefined}>{notice ?? question}</div>}
      <div className="alr-add-actions">
        <button type="button" className="alr-add-save" disabled={!canSave}
                onClick={() => void (held && !psa ? replace(held) : save())}>
          {held ? `Replace ${labelOf(held)} with ${valueStr}` : preset ? 'Add' : 'Save'}
        </button>
        <button type="button" className="alr-add-cancel" onClick={() => send({ type: 'cancel' })}>
          Cancel
        </button>
      </div>
    </div>
  );
}
