import type { HealthInputs } from '@roadmap/health-core/types';
import { FIELD_METRIC_MAP, type ApiMeasurement, type FormStage } from '@roadmap/health-core/mappings';
import { type UnitSystem } from '@roadmap/health-core/units';
import { getDisplayLabel, hasUnitChoice } from '@roadmap/health-core/units-display';
import { dayOf, localDay } from '@roadmap/health-core/merge';
import { useEffect } from 'react';
import { leftover } from '../lib/after-jump';
import { refuseTypedPast } from '../lib/blood-test-cell';
import { formatShortDate } from '../lib/constants';
import type { useAutoAdvance } from '../lib/useAutoAdvance';
import type { FieldUnitToggle } from '../lib/useBloodDraftUnits';
import type { PanelOnboarding } from '../hooks/useOnboarding';
import { CommitTickButton } from './CommitTickButton';
import { previousReference, WEIGHT_STILL_COUNTS_ID } from './WeightStillCounts';
import { errorAria, type FormKit } from './form-kit';
import { inPackYears, inPsaRow } from './ScreeningQuestions';

interface FieldConfig {
  field: keyof HealthInputs;
  name: string;
}

export const WEIGHT_FIELD: FieldConfig = { field: 'weightKg', name: 'Weight' };

/** Inputs blurred manually on tab close, since a closing tab fires no blur. */
export const leftOnClose = (el: Element): boolean => inPsaRow(el) || inPackYears(el) || el.id === WEIGHT_FIELD.field || !!el.closest('.supplement-which');

const hasUnitToggle = (field: string): boolean => {
  const metric = FIELD_METRIC_MAP[field];
  return !!metric && hasUnitChoice(metric);
};

interface LongitudinalFieldProps {
  config: FieldConfig;
  form: FormKit;
  savedOf: (field: string) => { previous: ApiMeasurement | undefined; shown: string };
  formStage: FormStage;
  onToggleFieldUnit: FieldUnitToggle;
  fieldUnit: (field: string) => UnitSystem;
  weightRef: (el: HTMLInputElement | null) => void;
  toDisplay: (field: string, siValue: number | undefined) => string;
  toStored: (field: string, number: number | undefined) => number | undefined;
  rested: PanelOnboarding['rested'];
  answered: PanelOnboarding['answered'];
  advanceToMyHealth: ReturnType<typeof useAutoAdvance>;
  hasApiResponse: boolean;
  scheduleLongitudinalSave: () => void;
  flushLongitudinalSave: () => void;
}

// A replacement weight saves through the same path. Keep one active row per day.
export function LongitudinalField({
  config, form, savedOf, formStage, onToggleFieldUnit, fieldUnit, weightRef, toDisplay, toStored,
  rested, answered, advanceToMyHealth, hasApiResponse, scheduleLongitudinalSave, flushLongitudinalSave,
}: LongitudinalFieldProps) {
  const { inputs, rawInputs, setRawInputs, errors, updateField, read, unreadable, range, typeIn, settleOnEnter, rangeWait } = form;
  const onNumericEnter = (e: React.KeyboardEvent<HTMLInputElement>) => { settleOnEnter(e); autoSaveOnEnterKey(e); };

  const autoSaveOnBlur = () => { if (hasApiResponse) scheduleLongitudinalSave(); };
  const autoSaveOnEnterKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (hasApiResponse) flushLongitudinalSave();
  };

  const { field, name } = config;
  const r = range(field);
  const { previous, shown } = savedOf(field);
  const value = rawInputs[field] ?? toDisplay(field, (inputs[field] as number | undefined) ?? previous?.value);
  const enter = (raw: string) => {
    typeIn(field, raw);
    setRawInputs(prev => ({ ...prev, [field]: raw }));
    const { number: n, refused } = read(field, raw);
    const complete = n !== undefined && /^\d{2,3}$/.test(raw) && n >= r.min && n <= r.max;
    if (field === 'weightKg' && rested) advanceToMyHealth(complete ? { ambiguous: /^\d{2}$/.test(raw) && n * 10 <= r.max, advance: rested } : null);
    // Text it cannot read drops the number typed before. A saved weight stays.
    updateField(field, toStored(field, n), fieldUnit(field));
    if (field === 'weightKg' && !refused) answered?.('weightKg');
  };
  // "175 lbs" refused in the kg box reads once the box is in lbs.
  useEffect(() => {
    if (!unreadable[field] || read(field, value).refused) return;
    enter(value);
    setRawInputs(({ [field]: _read, ...rest }) => rest);
    autoSaveOnBlur();
  }, [fieldUnit(field)]);
  const needsAttention = field === 'weightKg' && formStage === 1 && inputs.heightCm !== undefined && inputs.weightKg === undefined;
  return (
    <div className={`health-field${needsAttention ? ' field-attention' : ''}`} key={field}>
      <label htmlFor={field}>
        {name}{' '}
        {hasUnitToggle(field) ? (
          <button
            type="button"
            className="unit-toggle-pill" data-unit-control
            onClick={(e) => { e.preventDefault(); onToggleFieldUnit(field); }}
            title={`Switch to ${fieldUnit(field) === 'si' ? 'conventional' : 'metric'} units`}
          >
            {getDisplayLabel(FIELD_METRIC_MAP[field]!, fieldUnit(field))}
          </button>
        ) : (
          FIELD_METRIC_MAP[field] ? <span>({getDisplayLabel(FIELD_METRIC_MAP[field]!, fieldUnit(field))})</span> : null
        )}
      </label>
      <div className="longitudinal-input-row" data-field={field}>
        <input
          // A number input cuts pasted words down to their number.
          type="text"
          inputMode="decimal"
          id={field} ref={field === 'weightKg' ? weightRef : undefined}
          onBeforeInput={refuseTypedPast('value')} {...errorAria(`${field}-error`, [unreadable[field], errors[field]], previous && rawInputs[field] === '' ? WEIGHT_STILL_COUNTS_ID : undefined)}
          value={value}
          onChange={(e) => { if (!leftover(e.target.value)) enter(e.target.value); }}
          onBlur={() => {
            rangeWait.settle();
            if (unreadable[field]) return;
            // Keep the raw empty string on blur or the saved weight will reappear.
            if (!previous || rawInputs[field] !== '') setRawInputs(prev => { const next = { ...prev }; delete next[field]; return next; });
            autoSaveOnBlur();
          }}
          onKeyDown={onNumericEnter}
          placeholder=""
          className={errors[field] ? 'error' : ''}
        />
        {hasApiResponse && inputs[field] !== undefined && (
          <CommitTickButton ariaLabel={`Save ${name.toLowerCase()}`} onClick={flushLongitudinalSave}/>
        )}
      </div>
      {previous && inputs[field] !== undefined && (
        <span className="previous-reference">{previousReference(shown, previous.recordedAt)}</span>
      )}
      {previous && inputs[field] === undefined && rawInputs[field] === undefined && dayOf(previous.recordedAt) !== localDay(new Date()) && (
        <span className="previous-reference">Saved {formatShortDate(previous.recordedAt)}</span>
      )}
      {(unreadable[field] || errors[field]) && (
        <span className="error-message" id={`${field}-error`}>{unreadable[field] || errors[field]}</span>
      )}
    </div>
  );
}
