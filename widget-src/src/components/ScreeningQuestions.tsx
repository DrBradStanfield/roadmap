import { screeningNumberError } from '@roadmap/health-core/screening-inputs';
import { Fragment, useEffect, useRef, useState } from 'react';
import { CommitTickButton } from './CommitTickButton';
import { errorAria, screeningField, selectId, type FormKit, type ScreeningDraw } from './form-kit';
import { hasNumericSyntax, refuseTypedNumber } from '../lib/blood-test-cell';
import { getShownErase, stillShown } from '../lib/roadmap-data';
import { formatShortDate } from '../lib/constants';
import { screeningsToInputs, type ApiMeasurement, type ApiScreening } from '@roadmap/health-core/mappings';
import { formatGradedOrLimit } from '@roadmap/health-core/lab-limits';
import { commaQuestion, parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { dayOf, localDay } from '@roadmap/health-core/merge';
import { newestUsablePsa } from '@roadmap/health-core/measurement-history';
import { SCREENING_TEXT, type FormField, type FormGroup, type FormSection } from '@roadmap/health-core/input-form';

interface ScreeningQuestionsProps extends ScreeningDraw {
  form: FormKit;
  screenings: ApiScreening[];
  onScreeningChange: (screeningKey: string, value: string) => void;
  openPsa: (from: HTMLElement) => void;
  psaDate: string | null;
  onPsaDateChange: (day: string) => void;
  onPsaCommit: (now: boolean) => void;
  bloodTestHistory: ApiMeasurement[];
  section: FormSection;
}

const PSA_ROW = 'psa-inline-row';
// Closing the tab can move focus out of the PSA row and trigger a save.
export const inPsaRow = (el: Element) => el.closest(`.${PSA_ROW}`) !== null;
export const inPackYears = (el: Element | null) => el?.id === selectId('lung_pack_years');

const IDS: Record<string, string> = { colorectal_followup_interval_years: 'colorectal-followup-interval', endometrial_abnormal_bleeding: 'endometrial-bleeding' };

// Saves on leaving: a number half typed (7 on the way to 7.5) is not an answer yet.
function ScreeningNumber({ field, onScreeningChange }: Pick<ScreeningQuestionsProps, 'onScreeningChange'> & {
  field: Extract<FormField, { kind: 'number' }>;
}) {
  const id = selectId(field.key);
  const [draft, setDraft] = useState<string | null>(null);
  const error = draft !== null && screeningNumberError(field, draft);
  const [erase] = useState(getShownErase);
  const commit = () => {
    if (draft === null || error || !stillShown(erase)) return;
    const next = draft === '' ? '' : String(parseLocalisedNumber(draft, field));
    setDraft(null);
    if (next !== field.value) onScreeningChange(field.key, next);
  };
  // However its sheet closes, the box unmounts, and React hears no blur then.
  const leave = useRef(commit);
  leave.current = commit;
  useEffect(() => () => leave.current(), []);
  return (
    <div className="health-field">
      <label htmlFor={id}>{field.label}</label>
      <input
        type="text"
        inputMode="decimal"
        id={id}
        {...errorAria(`${id}-error`, [error])}
        onKeyDown={e => { if (e.key === 'Enter') commit(); }}
        value={draft ?? field.value}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
      />
      {error && <span className="field-error" id={`${id}-error`}>{error}</span>}
      <span className="field-hint">{field.hint}</span>
    </div>
  );
}

export function ScreeningQuestions(props: ScreeningQuestionsProps) {
  const { form, screenings, onScreeningChange, psaDate, onPsaDateChange, onPsaCommit, bloodTestHistory, section } = props;
  const { inputs, rawInputs, setRawInputs, errors, updateField, readable, unreadable, typeIn, settleOnEnter, autoSaveGate, rangeWait } = form;

  const scr = screeningsToInputs(screenings);

  const note = (group: FormGroup, text: string) => !group.fields.length ? <p key={text} className="screening-age-message">{text}</p>
    : text === SCREENING_TEXT.colorectalEarly ? <div key={text} className="screening-notice">{text}</div>
    : <p key={text} className="screening-age-message">{text}</p>;

  const psaField = () => {
    const today = localDay(new Date());
    const value = rawInputs.psa ?? (inputs.psa !== undefined ? String(inputs.psa) : '');
    const psaDay = psaDate ?? today;
    const psaDayError = !psaDay || psaDay > today ? 'Choose a day up to today.' : null;
    // One PSA per day. A new value for the same day corrects the saved row.
    const psaHeld = inputs.psa === undefined ? undefined
      : bloodTestHistory.find(m => m.metricType === 'psa' && dayOf(m.recordedAt) === psaDay);
    const psaMeasurement = newestUsablePsa(bloodTestHistory, new Date());
    const psaPreviousLabel = psaHeld
      ? `Replaces ${formatGradedOrLimit('psa', psaHeld.value, 'si', psaHeld.comparator)} ng/mL`
      : psaMeasurement
      ? `${formatGradedOrLimit('psa', psaMeasurement.value, 'si', psaMeasurement.comparator)} ng/mL · ${formatShortDate(psaMeasurement.recordedAt)}`
      : null;

    return (
      <div className="health-field">
        <label htmlFor="psa-input">{SCREENING_TEXT.psaLabel}</label>
        {/* Save on row blur so a date picked after the value counts. */}
        <div className={PSA_ROW} onBlur={(e) => {
          if (autoSaveGate && !unreadable.psa && !e.currentTarget.contains(e.relatedTarget as Node | null)) onPsaCommit(false);
        }}>
          <input
            // A number input drops the sign of a pasted "<5".
            type="text"
            inputMode="decimal"
            id="psa-input"
            {...errorAria('psa-error', [unreadable.psa, errors.psa])}
            value={value}
            onChange={(e) => {
              const val = e.target.value;
              if (hasNumericSyntax(val) && refuseTypedNumber(e, value)) return;
              // "less than 0.1" and "0.1 or less" are no exact 0.1: read the text only when all of it is a number.
              const num = hasNumericSyntax(val.trim()) ? parseLocalisedNumber(val) : undefined;
              typeIn('psa', val);
              setRawInputs(prev => ({ ...prev, psa: val }));
              updateField('psa', num);
              readable('psa', e, val.trim() !== '' && num === undefined);
            }}
            onBlur={() => {
              if (unreadable.psa) return;
              rangeWait.settle();
              setRawInputs(prev => { const next = { ...prev }; delete next.psa; return next; });
            }}
            onKeyDown={(e) => {
              settleOnEnter(e);
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (autoSaveGate && !unreadable.psa) onPsaCommit(true);
            }}
            placeholder=""
            className={errors.psa ? 'error' : ''}
          />
          <input type="date" aria-label="PSA test date" value={psaDay} max={today}
                 onChange={(e) => onPsaDateChange(e.target.value)} />
          {autoSaveGate && inputs.psa !== undefined && (
            <CommitTickButton ariaLabel="Save PSA" onClick={() => onPsaCommit(true)}/>
          )}
        </div>
        {(unreadable.psa || errors.psa || psaDayError) && <span className="field-error" id="psa-error">{unreadable.psa ? (hasNumericSyntax(value.trim()) && commaQuestion(value)) || 'Enter a number' : errors.psa ?? psaDayError}</span>}
        <div className="field-meta">
          <span className="field-hint">{SCREENING_TEXT.psaHint}</span>
        </div>
        {psaPreviousLabel && (
          <button type="button" className="previous-value" onClick={e => props.openPsa(e.currentTarget)}>
            {psaPreviousLabel}
          </button>
        )}
      </div>
    );
  };

  const question = (field: FormField) => field.kind === 'measurement' ? psaField()
    : field.kind === 'number' ? <ScreeningNumber field={field} onScreeningChange={onScreeningChange} />
    : screeningField(field, scr, props, { id: IDS[field.key] });

  return (
    <div className="section-card">
    <section className="health-section">
      {section.groups.map((group) => (
        <div key={group.id} className="screening-group">
          {group.notes.map((text) => note(group, text))}
          {group.fields.map((field) => <Fragment key={'key' in field ? field.key : field.metric}>{question(field)}</Fragment>)}
        </div>
      ))}
    </section>
    </div>
  );
}
