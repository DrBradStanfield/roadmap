import { flushSync } from 'react-dom';
import { useRef, useState, type ReactNode } from 'react';
import { errorAria, focusById, type FormKit } from './form-kit';
import { ALCOHOL_OPTIONS, ALCOHOL_UNANSWERED } from '@roadmap/health-core/alcohol-question-words';
import { MONTHS_FULL } from '../lib/constants';
import { blockNonIntegerKeys } from '../lib/blood-test-cell';
import { SEXES } from '@roadmap/health-core/types';
import { type UnitSystem } from '@roadmap/health-core/units';
import { formatHeightDisplay } from '@roadmap/health-core/units-display';
import { sexLabel } from '@roadmap/health-core/input-form';
import { identityFieldRange, isBirthYearClearlyInvalid } from '@roadmap/health-core/validation';
import { parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { useLeaveField } from '../hooks/useOnboarding';

type AboutKey = 'height' | 'sex' | 'birth' | 'alcohol';

export function SexField(props: { form: FormKit; aboutYouLow: boolean }) {
  const { form: { inputs, updateField, errors }, aboutYouLow } = props;
  return (
    <div className={`health-field${!inputs.sex ? ' field-attention' : ''}`}>
      <label>Sex</label>
      <div className="sex-toggle" role="radiogroup" aria-label="Sex">
        {SEXES.map(sex => (
          <button
            key={sex}
            type="button"
            role="radio"
            aria-checked={inputs.sex === sex}
            className={`sex-toggle-btn${inputs.sex === sex ? ' sex-toggle-btn--active' : ''}`}
            onClick={() => { updateField('sex', sex); if (!inputs.birthMonth) focusById('birthMonth'); }}
          >
            {sexLabel(sex)}
          </button>
        ))}
      </div>
      {(!inputs.sex || aboutYouLow) && <p className="field-why">Used to calculate ideal body weight, kidney function, and screening programs.</p>}
      {errors.sex && <span className="error-message">{errors.sex}</span>}
    </div>
  );
}

export function AlcoholField(props: { form: FormKit }) {
  const { form: { inputs, updateField } } = props;
  return (
    <div className="health-field">
      <label>Alcohol</label>
      <div id="alcohol" className="sex-toggle" role="group" aria-label="Alcohol">
        {ALCOHOL_OPTIONS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={inputs.alcohol === value}
            className={`sex-toggle-btn${inputs.alcohol === value ? ' sex-toggle-btn--active' : ''}`}
            onClick={() => updateField('alcohol', inputs.alcohol === value ? undefined : value)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="field-why">Used to decide whether advice on alcohol applies to you.</p>
    </div>
  );
}

interface BirthFieldsProps {
  form: FormKit;
  /** Keep the field shown across remounts and while the year is cleared for retyping. */
  yearShown: boolean;
  /** An edit counts even if the year is incomplete or cleared. */
  onYearAnswered?: () => void;
  onYearLeft?: () => void;
  onYearComplete?: () => void;
}

export function BirthFields(props: BirthFieldsProps) {
  const { form, yearShown, onYearAnswered, onYearLeft, onYearComplete } = props;
  const yearRef = useLeaveField(onYearLeft);
  const monthByPointer = useRef(false);
  const { inputs, errors, updateField, typeIn, blurOnWheel, settleOnEnter, rangeWait } = form;
  const sharedBirthError = !!errors.birthMonth && errors.birthMonth === errors.birthYear;
  return (
    <>
      <div className="health-field-group">
        <div className={`health-field${!inputs.birthMonth && !inputs.birthYear ? ' field-attention' : ''}`}>
          <label htmlFor="birthMonth">Birth Month</label>
          <select
            id="birthMonth"
            value={inputs.birthMonth || ''}
            {...errorAria('birthMonth-error', [errors.birthMonth])}
            // Arrow keys can fire change on a closed select on Windows. Keep focus there (WCAG 3.2.2).
            onPointerDown={() => { monthByPointer.current = true; }}
            onKeyDown={() => { monthByPointer.current = false; }}
            onChange={(e) => {
              const month = parseLocalisedNumber(e.target.value);
              if (month === undefined || inputs.birthYear || !monthByPointer.current) { updateField('birthMonth', month); return; }
              // iOS Safari only opens the keyboard for focus() inside the user event, so flushSync before focusing.
              flushSync(() => updateField('birthMonth', month));
              document.getElementById('birthYear')?.focus();
            }}
          >
            <option value="">Month...</option>
            {MONTHS_FULL.map((m, i) => (
              <option key={i + 1} value={i + 1}>{m.label}</option>
            ))}
          </select>
          {errors.birthMonth && <span className="error-message" id="birthMonth-error">{errors.birthMonth}</span>}
          {errors.birthYear && !sharedBirthError && <span className="error-message" id="birthYear-error">{errors.birthYear}</span>}
        </div>

        {yearShown && (
          <div className={`health-field stage-reveal${!inputs.birthYear ? ' field-attention' : ''}`}>
            <label htmlFor="birthYear">Birth Year</label>
            <input
              type="number"
              id="birthYear"
              ref={yearRef}
              {...errorAria(sharedBirthError ? 'birthMonth-error' : 'birthYear-error', [errors.birthYear])}
              onKeyDown={e => { blockNonIntegerKeys(e); settleOnEnter(e); }}
              onWheel={blurOnWheel}
              value={inputs.birthYear || ''}
              onChange={(e) => {
                const num = parseLocalisedNumber(e.target.value);
                if (num !== undefined && (!Number.isInteger(num) || isBirthYearClearlyInvalid(num))) return;
                typeIn('birthYear', e.target.value);
                updateField('birthYear', num);
                onYearAnswered?.();
                const years = identityFieldRange('birthYear')!;
                if (onYearComplete && inputs.birthMonth && num !== undefined && /^\d{4}$/.test(e.target.value) && num >= years.min && num <= years.max) {
                  onYearComplete();
                }
              }}
              onBlur={rangeWait.settle}
              placeholder=""
              min="1900"
              max={new Date().getFullYear()}
            />
          </div>
        )}

      </div>
      <p className="field-why">Used to calculate age-based screening suggestions (cancer, bone density) and kidney function.</p>
    </>
  );
}

interface AboutRowsProps {
  form: FormKit;
  /** Includes held range errors so a refused answer keeps its row open. */
  allErrors: Record<string, string>;
  unitSystem: UnitSystem;
  planAge: number | undefined;
  editors: Record<AboutKey, ReactNode>;
}

// Unmount after an erase so open rows do not carry over to the next record.
export function AboutRows(props: AboutRowsProps) {
  const { form: { inputs, unreadable }, allErrors, unitSystem, planAge, editors } = props;
  const [aboutOpen, setAboutOpen] = useState<ReadonlySet<AboutKey>>(new Set());
  const month = inputs.birthMonth ? MONTHS_FULL[inputs.birthMonth - 1]?.label : undefined;
  const rows: Array<{ key: AboutKey; label: string; value: string | null; missing: boolean; editor: ReactNode }> = [
    { key: 'height', label: 'Height', editor: editors.height,
      value: inputs.heightCm != null ? formatHeightDisplay(inputs.heightCm, unitSystem) : null,
      missing: inputs.heightCm == null || !!allErrors.heightCm || !!unreadable.heightCm },
    { key: 'sex', label: 'Sex', editor: editors.sex,
      value: inputs.sex ? sexLabel(inputs.sex) : null,
      missing: !inputs.sex || !!allErrors.sex },
    { key: 'birth', label: 'Birth', editor: editors.birth,
      value: inputs.birthYear ? `${[month, inputs.birthYear].filter(Boolean).join(' ')}${planAge !== undefined ? ` (Age ${planAge})` : ''}` : null,
      missing: !inputs.birthYear || !!allErrors.birthMonth || !!allErrors.birthYear },
    // Unanswered is valid for alcohol, so this row never auto-opens.
    { key: 'alcohol', label: 'Alcohol', editor: editors.alcohol, missing: false,
      value: ALCOHOL_OPTIONS.find(o => o.value === inputs.alcohol)?.label ?? ALCOHOL_UNANSWERED },
  ];
  const open = (key: AboutKey) => {
    setAboutOpen(prev => new Set(prev).add(key));
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-about="${key}"]`);
      (row?.querySelector<HTMLElement>('input, select, [role="radio"]') ?? row?.querySelector<HTMLElement>('button'))?.focus();
    });
  };
  const done = (key: AboutKey) => {
    setAboutOpen(prev => { const next = new Set(prev); next.delete(key); return next; });
    focusById(`about-${key}`);
  };
  const opened = rows.filter(row => row.missing && !aboutOpen.has(row.key)).map(row => row.key);
  if (opened.length > 0) setAboutOpen(prev => new Set([...prev, ...opened]));
  return (
    <ul className="md-rows about-rows">
      {rows.map(row => {
        return (
          <li key={row.key}>
            {aboutOpen.has(row.key) || row.missing ? (
              <div className="about-editor" data-about={row.key}>
                {row.editor}
                <button type="button" className="md-back about-done" onClick={() => done(row.key)}>Done</button>
              </div>
            ) : (
              <button type="button" id={`about-${row.key}`} className="about-row" onClick={() => open(row.key)}>
                <span className="about-row-label">{row.label}</span>
                {row.value ? <span className="about-row-value">{row.value}</span> : <span className="md-row-add">Add</span>}
                <span aria-hidden="true" className="mh-chevron"/>
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
