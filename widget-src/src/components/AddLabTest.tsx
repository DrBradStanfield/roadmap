import { useEffect, useId, useReducer, useRef, useState, type MutableRefObject } from 'react';
import { canonicalToReported } from '@roadmap/health-core/units-reported';
import { asciiDigits } from '@roadmap/health-core/parseNumber';
import { readNumericCell, typedTextError } from '@roadmap/health-core/cell-input';
import { isOwnUnit } from '@roadmap/health-core/own-unit';
import { numberText } from '@roadmap/health-core/typed-number';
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
import { focusDropped } from '../lib/dropped-focus';
import { useUnfinished } from '../lib/unfinished';
import { activeRowIndex, slotOf, type CorrectFn, type Refused, type SaveTask } from '../lib/matrix-save';
import type { ApiLabValue } from '../lib/api-types';

/** `value` is in the displayed unit. `stored` is in the unit the row keeps. */
interface Held { id: string; slot: string; value: number; unit: string; stored: number; comparator?: Comparator }

const CORE_ON_LAB_PAGE = 'Add this test from its row in Blood tests.';

export const RECORD_CHANGED = 'Not saved: your record changed since you opened this form.';

const otherName = (testKey: string, customName: string) => (testKey === 'custom' ? customName.trim() : '');

const TRY_AGAIN = 'Could not save — please try again.';

// `form` identifies one opening so a late save cannot change a reopened form.
// `openAt` is the erase identity shown at open. `held` is the value Replace would correct.
interface Opened { form: symbol; openAt: string; notice: string | null; held: Held | null }
export type AddMode =
  | { kind: 'closed'; notice: string | null }
  | ({ kind: 'open' } & Opened)
  | ({ kind: 'saving' } & Opened);
export type AddEvent =
  | { type: 'open'; form: symbol; openAt: string }
  | { type: 'edit' }
  | { type: 'refuse'; notice: string; held?: Held }
  | { type: 'save' }
  | { type: 'replace' }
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
  // Omitting held keeps the offer. Clear it with null if the value changed on another device.
  return { ...state, kind: 'open', notice: event.notice, held: event.held === undefined ? state.held : event.held };
}

type SavePsa = (tasks: SaveTask[], erase: string) => Promise<Refused>;

export function AddLabTest({ savePsa, onAdded, labValues = [], coreValues = [], onCorrect, preset, dirtyRef, erase }: {
  // Supply only when the plan offers PSA.
  savePsa?: SavePsa;
  onAdded: () => void;
  labValues?: ApiLabValue[];
  coreValues?: ApiMeasurement[];
  /** Correct the named row in place. Never add a second active value for the same test and day. */
  onCorrect?: CorrectFn;
  preset?: { metricName: string; unit: string };
  // A value page asks before leaving a typed, unsaved value.
  dirtyRef?: MutableRefObject<boolean>;
  /** The erase on screen. Another one closes the form. */
  erase?: string;
}) {
  // A count in % belongs to the share’s test.
  const presetName = preset && labNameForUnit(preset.metricName, preset.unit);
  const presetKey = presetName && (LAB_CATALOG.some(e => e.key === presetName) ? presetName : 'custom');
  const [mode, send] = useReducer(addTransition, { kind: 'closed', notice: null });
  useEffect(() => send({ type: 'cancel' }), [erase]);
  const [testKey, setTestKey] = useState(presetKey ?? ''); // catalogue key | 'custom' | ''
  const [customName, setCustomName] = useState(presetKey === 'custom' ? preset!.metricName : '');
  const [customUnit, setCustomUnit] = useState(presetKey === 'custom' ? preset!.unit : '');
  const [valueStr, setValueStr] = useState('');
  const [date, setDate] = useState(() => localDay(new Date()));
  const dirty = mode.kind !== 'closed' && valueStr.trim() !== '';
  if (dirtyRef) dirtyRef.current = dirty;
  useUnfinished(() => dirty);
  useEffect(() => () => { if (dirtyRef) dirtyRef.current = false; }, []);

  const addRef = useRef<HTMLButtonElement>(null);
  const dayErrorId = useId();
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && addRef.current && focusDropped(addRef.current)) addRef.current.focus({ preventScroll: true });
    wasOpen.current = !addRef.current;
  }, [mode.kind]);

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
      <button ref={addRef} type="button" className="alr-add-btn" onClick={open}>
        {preset ? '+ Add a value' : '+ Add a blood test'}
      </button>
      {mode.notice && <div className="alr-add-notice" role="alert">{mode.notice}</div>}
    </>);
  }
  const { form, openAt, notice, held } = mode;

  const psa = testKey === 'psa' && savePsa;
  const entry = LAB_CATALOG.find(e => e.key === testKey);
  const metricName = psa ? 'psa' : entry ? entry.key : labNameForUnit(otherName(testKey, customName), customUnit.trim());
  const unit = psa ? cellLabel('psa', 'si') : entry ? entry.unit : customUnit.trim();
  const core = bloodTestKeyOf(metricName);
  const text = numberText(asciiDigits(valueStr), written => isOwnUnit(core ?? metricName, unit, written));
  const value = readNumericCell(text);
  const question = valueStr.trim() && value === undefined ? typedTextError(text) : null;
  const slot = core ? slotKey('measurement', core, date) : slotKey('lab', metricName, date);
  const stored = core && value !== undefined ? coreStored(core, value, unit)?.value : value;
  const canSave = mode.kind === 'open' && !!metricName && !!date && date <= localDay(new Date()) &&
    value !== undefined;

  const dayError = !date || date > localDay(new Date()) ? 'Choose a day up to today.' : null;

  // Every edit must withdraw the offer to replace the previously named value.
  const clearNotice = () => send({ type: 'edit' });

  const known = entry ?? resolveLabCatalogEntry(metricName);
  const labelOf = (v: Held) => `${savedLabText(v.value, v.comparator)} ${displayLabUnit(v.unit, known)}`;
  const describes = (v: Held) => v.slot === slot && displayLabUnit(v.unit, known) === displayLabUnit(unit, known);

  const heldOf = (id: string): Held | undefined => {
    if (!core) {
      const v = labValues.find(v => v.id === id);
      return v && { id, slot, value: v.value, unit: v.unit, stored: v.value, comparator: v.comparator };
    }
    const m = coreValues.find(m => m.id === id);
    const shown = m && canonicalToReported(core, m.value, unit);
    return m && shown != null ? { id, slot, value: shown, unit, stored: m.value, comparator: m.comparator } : undefined;
  };

  const replace = async (there: Held) => {
    if (mode.kind !== 'open') return;
    // Recheck the test, day and unit before correcting the named row.
    if (!describes(there)) { clearNotice(); return; }
    send({ type: 'replace' });
    try {
      const status = await onCorrect!(there.id, stored!, openAt);
      if (status === 'ok') send({ type: 'saved', form });
      else if (openAt !== getEraseIdentity()) send({ type: 'recordChanged', form });
      else send({ type: 'failed', form, notice: saveErrorText(status), held: status === 'changed' ? null : undefined });
    } catch {
      send({ type: 'failed', form, notice: TRY_AGAIN });
    }
  };

  const save = async () => {
    if (!canSave) return;
    // Refused because adding would write to the core blood slot, which this value page never shows.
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
      // Keep the page’s own name so the writer finds the existing series.
      const result = await addLabValue({ metricName: preset ? preset.metricName : metricName, unit, value: value!, day: date, ...(preset ? { existingSeries: true } : null) }, openAt);
      if (!result && openAt !== getEraseIdentity()) {
        send({ type: 'recordChanged', form });
      } else if (!result) {
        send({ type: 'failed', form, notice: TRY_AGAIN });
      } else if (result.ok) {
        trackProductEvent('lab_row_added');
        send({ type: 'saved', form });
        onAdded(); // The page must reread a saved value even if the form closed.
      } else if (result.bound) {
        send({ type: 'failed', form, notice: (core && labRangeMessage(core, unit, result.bound)) || SAVE_ERRORS.invalid });
      } else {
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
        aria-invalid={!!dayError || undefined}
        aria-describedby={dayError ? dayErrorId : undefined}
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
      {(notice ?? question) && <div className="alr-add-notice" role={notice ? 'alert' : undefined}>{notice ?? question}</div>}
      {dayError && <div className="alr-add-notice" id={dayErrorId}>{dayError}</div>}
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
