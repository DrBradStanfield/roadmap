// Cancer screening's questions, one section of the form, drawn from its health-core descriptor (planForms'
// screeningForm, which the iPhone engine draws too): its intro, each group's title and notes, and its questions in
// the order, words and options the descriptor holds, which also decides which show (US-30 AC17). This file adds only
// how each is drawn, and the PSA row, which it draws by hand.
import { screeningNumberError } from '@roadmap/health-core/screening-inputs';
import { Fragment, useState } from 'react';
import { CommitTickButton } from './CommitTickButton';
import { errorAria, interceptHistory, screeningField, selectId, type FormKit, type ScreeningDraw } from './form-kit';
import type { Placement } from './MyHealth';
import { refuseTypedNumber, blockBadNumericKeys, blockNonIntegerKeys } from '../lib/blood-test-cell';
import { formatShortDate } from '../lib/constants';
import { screeningsToInputs, type ApiMeasurement, type ApiScreening } from '@roadmap/health-core/mappings';
import { formatGradedOrLimit } from '@roadmap/health-core/lab-limits';
import { parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { dayOf, localDay } from '@roadmap/health-core/merge';
import { newestUsablePsa } from '@roadmap/health-core/measurement-history';
import { SCREENING_TEXT, type FormField, type FormGroup, type FormSection } from '@roadmap/health-core/input-form';

interface ScreeningQuestionsProps extends ScreeningDraw {
  place: Placement;
  form: FormKit;
  screenings: ApiScreening[];
  onScreeningChange: (screeningKey: string, value: string) => void;
  psaDate: string | null;
  onPsaDateChange: (day: string) => void;
  onPsaCommit: (now: boolean) => void;
  bloodTestHistory: ApiMeasurement[];
  /** The section from HealthTool's forms (health-core planForms). */
  section: FormSection;
}

const PSA_ROW = 'psa-inline-row';
/** Whether `el` is in the PSA row, whose blur commits the PSA: a closing tab moves the focus out first (HealthTool, US-06 AC15). */
export const inPsaRow = (el: Element) => el.closest(`.${PSA_ROW}`) !== null;

/** Selects whose id is not their key with hyphens. */
const IDS: Record<string, string> = { colorectal_followup_interval_years: 'colorectal-followup-interval', endometrial_abnormal_bleeding: 'endometrial-bleeding' };

function ScreeningNumber({ field, form, onScreeningChange }: Pick<ScreeningQuestionsProps, 'form' | 'onScreeningChange'> & {
  field: Extract<FormField, { kind: 'number' }>;
}) {
  const id = selectId(field.key);
  const [draft, setDraft] = useState<{ value: string; message: string } | null>(null);
  const value = draft?.value ?? field.value;
  const error = form.unreadable[field.key] ? 'Enter a number' : draft?.message;
  return (
    <div className="health-field">
      <label htmlFor={id}>{field.label}</label>
      <input
        type="number"
        id={id}
        {...errorAria(`${id}-error`, [error])}
        onKeyDown={blockNonIntegerKeys}
        onWheel={form.blurOnWheel}
        value={value}
        onChange={(e) => {
          if (refuseTypedNumber(e, value)) return;
          const next = e.target.value;
          const bad = !form.readable(field.key, e);
          const message = bad ? null : screeningNumberError(field, next);
          setDraft(message ? { value: next, message } : null);
          if (!bad && !message) onScreeningChange(field.key, next);
        }}
        placeholder=""
        min={field.min}
        max={field.max}
        step="1"
      />
      {error && <span className="field-error" id={`${id}-error`}>{error}</span>}
      <span className="field-hint">{field.hint}</span>
    </div>
  );
}

// Drawn by My health only when the forms hold the section, so it draws no empty Screening topic (US-62 AC17).
export function ScreeningQuestions(props: ScreeningQuestionsProps) {
  const { place, form, screenings, onScreeningChange, psaDate, onPsaDateChange, onPsaCommit, bloodTestHistory, section } = props;
  const { inputs, rawInputs, setRawInputs, errors, updateField, readable, unreadable, range, typeIn, blurOnWheel, settleOnEnter, autoSaveGate, rangeWait } = form;

  const scr = screeningsToInputs(screenings);

  /** A group's note: in place of its questions; the colorectal early-start notice; else a by-age note, which a
   *  suggestion saying it hides. */
  const note = (group: FormGroup, text: string) => !group.fields.length ? <p key={text} className="screening-age-message">{text}</p>
    : text === SCREENING_TEXT.colorectalEarly ? <div key={text} className="screening-notice">{text}</div>
    : place.noteShown(group.id, text) && <p key={text} className="screening-age-message">{text}</p>;

  /** The PSA row: its value with an inline date picker, drawn by hand. */
  const psaField = () => {
    const today = localDay(new Date());
    const value = rawInputs.psa ?? (inputs.psa !== undefined ? String(inputs.psa) : '');
    const psaDay = psaDate ?? today;
    const psaDayError = !psaDay || psaDay > today ? 'Choose a day up to today.' : null;
    // One PSA per day: a value typed for a day that holds one corrects it, so say so,
    // while a value is typed (US-06 AC15).
    const psaHeld = inputs.psa === undefined ? undefined
      : bloodTestHistory.find(m => m.metricType === 'psa' && dayOf(m.recordedAt) === psaDay);
    const psaMeasurement = newestUsablePsa(bloodTestHistory, new Date()); // the PSA the plan reads (US-06 AC14)
    const psaPreviousLabel = psaHeld
      ? `Replaces ${formatGradedOrLimit('psa', psaHeld.value, 'si', psaHeld.comparator)} ng/mL`
      : psaMeasurement
      ? `${formatGradedOrLimit('psa', psaMeasurement.value, 'si', psaMeasurement.comparator)} ng/mL · ${formatShortDate(psaMeasurement.recordedAt)}`
      : null;

    return (
      <div className="health-field">
        <label htmlFor="psa-input">{SCREENING_TEXT.psaLabel}</label>
        {/* Saves once focus leaves the row, so a date picked after the value counts (US-06 AC15). */}
        <div className={PSA_ROW} onBlur={(e) => {
          if (autoSaveGate && !unreadable.psa && !e.currentTarget.contains(e.relatedTarget as Node | null)) onPsaCommit(false);
        }}>
          <input
            type="number"
            id="psa-input"
            {...errorAria('psa-error', [unreadable.psa, errors.psa])}
            onWheel={blurOnWheel}
            value={value}
            onChange={(e) => {
              if (refuseTypedNumber(e, value)) return;
              const val = e.target.value;
              typeIn('psa', val);
              setRawInputs(prev => ({ ...prev, psa: val }));
              if (!readable('psa', e)) return;
              if (val === '') {
                updateField('psa', undefined);
              } else {
                const num = parseLocalisedNumber(val);
                if (num !== undefined) updateField('psa', num);
              }
            }}
            onBlur={() => {
              if (unreadable.psa) return;
              rangeWait.settle();
              setRawInputs(prev => { const next = { ...prev }; delete next.psa; return next; });
            }}
            onKeyDown={(e) => {
              blockBadNumericKeys(e); settleOnEnter(e);
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (autoSaveGate && !unreadable.psa) onPsaCommit(true);
            }}
            placeholder=""
            step="0.1"
            min={range('psa').min}
            max={range('psa').max}
            className={errors.psa ? 'error' : ''}
          />
          <input type="date" aria-label="PSA test date" value={psaDay} max={today}
                 onChange={(e) => onPsaDateChange(e.target.value)} />
          {autoSaveGate && inputs.psa !== undefined && (
            <CommitTickButton ariaLabel="Save PSA" onClick={() => onPsaCommit(true)}/>
          )}
        </div>
        {(unreadable.psa || errors.psa || psaDayError) && <span className="field-error" id="psa-error">{unreadable.psa ? 'Enter a number' : errors.psa ?? psaDayError}</span>}
        <div className="field-meta">
          <span className="field-hint">{SCREENING_TEXT.psaHint}</span>
          {psaPreviousLabel && (
            <a
              className="previous-value"
              href="#health-history"
              onClick={interceptHistory('psa')}
              target="_blank"
              rel="noopener noreferrer"
            >{psaPreviousLabel}</a>
          )}
        </div>
      </div>
    );
  };

  const question = (field: FormField) => field.kind === 'measurement' ? psaField()
    : field.kind === 'number' ? <ScreeningNumber field={field} form={form} onScreeningChange={onScreeningChange} />
    : screeningField(field, scr, props, { id: IDS[field.key] });

  return (
    <div className="section-card">
    <section className="health-section screening-cascade">
      <p className="health-section-desc">{section.intro}</p>
      {section.groups.map((group) => (
        <div key={group.id} className="screening-group">
          <h4>{group.title}</h4>
          {place.in(group.id)}
          {group.notes.map((text) => note(group, text))}
          {group.fields.map((field) => <Fragment key={'key' in field ? field.key : field.metric}>{question(field)}</Fragment>)}
        </div>
      ))}
    </section>
    </div>
  );
}
