// The form: the onboarding's questions and About you, the vitals, the blood-test
// grids, the medicine, screening and supplement questions, and the value pages'
// state. My health (MyHealth.tsx, US-62 phase 5) lays its parts out by topic,
// through the slots this hands its `children`.
import { SectionIcon } from './icons';
import { sheetTransition } from './RecordSheets';
import type { FileMedication } from '@roadmap/health-core/roadmap-file';
import { useEffect, useReducer, useState, useMemo, useRef, type MutableRefObject, type ReactNode } from 'react';
import type { UploadOpen } from './UploadModal';
import type { PlanBasis } from '@roadmap/health-core/plan-basis';
import type { FormSection } from '@roadmap/health-core/input-form';
import { type HealthInputs, type ScreeningInputs } from '@roadmap/health-core/types';
import type { CorrectFn, Refused, SaveTask } from '../lib/matrix-save';
import { mayStillFit } from '../lib/blood-test-cell';
import { lpaRowsToCheck } from '../lib/lpa-unit';
import { useRangeWait } from '../lib/useRangeWait';
import { useAutoAdvance } from '../lib/useAutoAdvance';
import type { ApiLabValue, ApiSupplement } from '../lib/api-types';
import type { FieldUnitToggle, UnitSwitchSource } from '../lib/useBloodDraftUnits';
import { useLeaveField, type PanelOnboarding } from '../hooks/useOnboarding';

import { FIELD_METRIC_MAP, type ApiMeasurement, type ApiScreening, METRIC_TO_FIELD } from '@roadmap/health-core/mappings';
import { type LpaUnit, type UnitSystem, fromCanonicalValue, toCanonicalValue, UNIT_DEFS } from '@roadmap/health-core/units';
import { getDisplayLabel, getDisplayRange } from '@roadmap/health-core/units-display';
import { identityFieldRange } from '@roadmap/health-core/validation';
import { formatValue } from '@roadmap/health-core/lab-limits';
import { commaQuestion } from '@roadmap/health-core/parseNumber';
import { ENTER_A_NUMBER, hasNumericSyntax, readNumericCell } from '@roadmap/health-core/cell-input';
import { metricNumberText } from '../lib/blood-test-cell';
import { localDay } from '@roadmap/health-core/merge';
import { screeningWrites, readScreening } from '@roadmap/health-core/input-form';
import { FORM_PLACES_START, transition as placeFields, weightBesideHeight } from '@roadmap/health-core/form-places';
import { monthOptions } from '../lib/month-options';
import type { BloodTestPrefillFn } from './BloodTestTimeline';
import { useMoveTest, type MoveTestApi } from './MoveTestPanel';
import type { VitalsPrefillFn } from './StartingInfoVitals';
import { ReadingContext } from './library/ReadingLink';
import { LibraryRoute } from './library/LibraryRoute';
import { useValuePage, type RevealCell } from '../lib/useValuePage';
import { type RowContext } from './MyDataRows';
import { ValuePage } from './ValuePage';
import { WeightStillCounts } from './WeightStillCounts';
import { AddLabTest } from './AddLabTest';
import { SupplementsSection } from './SupplementsSection';
import type { FormSlots } from './MyHealth';
import type { FormKit } from './form-kit';
import { ScreeningQuestions } from './ScreeningQuestions';
import { BoneDensity } from './BoneDensity';
import { AboutRows, AlcoholField, BirthFields, SexField } from './AboutYou';
import { HeightField, useHeightPair } from './HeightField';
import { LpaChecks } from './LpaChecks';
import { LongitudinalField, WEIGHT_FIELD } from './LongitudinalField';
import { MyDataTable } from './MyDataTable';
import { useAboutCardMove } from '../hooks/useAboutCardMove';


export interface InputPanelProps {
  /** My health, laid out from the form's parts (US-62 phase 5). */
  children: (form: FormSlots) => ReactNode;
  inputs: Partial<HealthInputs>;
  /** One field's new value; `unit`: the unit a weight or waist was typed in. */
  onChange: <K extends keyof HealthInputs>(field: K, value: HealthInputs[K] | undefined, unit?: UnitSystem) => void;
  errors: Record<string, string>;
  unitSystem: UnitSystem;
  lpaUnit: LpaUnit;
  onUnitSwitch: UnitSwitchSource; // this tab's unit switch (useUnits): the blood-test matrix re-reads its typed cells
  unitOverrides: Record<string, UnitSystem>;
  onToggleFieldUnit: FieldUnitToggle;
  startUnitOf: (field: string) => UnitSystem; // this device's units before the record's (useUnits), for kept drafts with no unit
  previousMeasurements: ApiMeasurement[];
  bloodTestHistory: ApiMeasurement[];
  /** Full vitals history (weight / waist / sys-BP / dia-BP). Same source
   *  as bloodTestHistory — just a different filter. */
  vitalsHistory: ApiMeasurement[];
  /** Stored additional lab values (beyond the core 8) — read-only surfacing
   *  beneath the matrix (US-21 phase 1). */
  labValues: ApiLabValue[];
  /** US-21 phase 2: present = manual add enabled; called after a saved add. */
  offersPsa?: boolean;
  onLabValueAdded?: () => void;
  /** `erase`: the erase the values were typed under (US-16 AC2a); the page's shown one by default. */
  onSaveBloodTestBatch: (tasks: SaveTask[], erase?: string) => Promise<Refused>;
  // Click-to-correct handler for saved cells in every matrix: blood tests,
  // vitals and the additional lab rows.
  onCorrectValue?: CorrectFn;
  /** Moves a saved blood test to another day (US-04 AC5), from either blood-test matrix. */
  moveTest?: MoveTestApi;
  onMedicationChange: FormSlots['saveMedicine'];
  screenings: ApiScreening[];
  /** False when the answer was not taken. */
  onScreeningChange: (screeningKey: string, value: string) => boolean | void;
  /** The PSA's day, YYYY-MM-DD (US-06 AC15): null until picked, today shows meanwhile. */
  psaDate: string | null;
  onPsaDateChange: (day: string) => void;
  /** The PSA row is committed (US-06 AC15): saved soon when left, at once on its tick or Enter. */
  onPsaCommit: (now: boolean) => void;
  supplements: ApiSupplement[];
  onSupplementChange: (key: string, name: string, doseValue: number | null, doseUnit: string | null, status?: string, startedAt?: string) => void;
  onSupplementDelete: (key: string) => void;
  /** Debounced auto-save: call on every input blur. Batches rapid blurs
   *  (e.g. systolic→diastolic tab) into one save 500ms after the last blur. */
  scheduleLongitudinalSave: () => void;
  /** Flush the debounced save immediately. Call on Enter so the user gets
   *  a save without waiting for the 500ms tail. */
  flushLongitudinalSave: () => void;
  isSavingLongitudinal: boolean;
  hasApiResponse: boolean;
  // Forwarded to each matrix, so the parent (HealthTool) can commit its
  // draft before the upload modal's own save.
  bloodTestFlushRef?: MutableRefObject<(() => Promise<void>) | null>;
  vitalsFlushRef?: MutableRefObject<(() => Promise<void>) | null>;
  // Forwarded to BloodTestTimeline so the chatbot can pre-fill a blood-test cell.
  bloodTestPrefillRef?: MutableRefObject<BloodTestPrefillFn | null>;
  // Forwarded to StartingInfoVitals so the chatbot can pre-fill + flash a
  // vitals cell. Non-null on the ref ⇒ the vitals matrix is mounted (the whole
  // form shows); HealthTool uses that to route vitals chat edits here vs the field.
  vitalsPrefillRef?: MutableRefObject<VitalsPrefillFn | null>;
  onboarding: PanelOnboarding;
  setShowUploadModal?: (open: UploadOpen) => void;
  /** What the plan was computed from. Null until there is a plan (no valid
   *  sex or height). */
  planBasis: Pick<PlanBasis, 'age'> | null;
  /** A chat edit that filled a grid cell (US-16 AC2): the table opens so the
   *  filled cell shows, phone and desktop. Each new edit is a new object. */
  shownErase?: string;
  medicationHistory?: FileMedication[];
  revealCell?: RevealCell;
}

export function InputPanel({
  children, inputs, onChange: updateField, errors: allErrors, unitSystem, lpaUnit, onUnitSwitch,
  unitOverrides, onToggleFieldUnit, startUnitOf,
  previousMeasurements, bloodTestHistory, vitalsHistory, labValues, onLabValueAdded, offersPsa, onSaveBloodTestBatch,
  onCorrectValue, moveTest,
  onMedicationChange,
  screenings, onScreeningChange, psaDate, onPsaDateChange, onPsaCommit,
  supplements, onSupplementChange, onSupplementDelete,
  scheduleLongitudinalSave, flushLongitudinalSave,
  isSavingLongitudinal, hasApiResponse,
  bloodTestFlushRef, vitalsFlushRef, bloodTestPrefillRef, vitalsPrefillRef,
  onboarding, setShowUploadModal, planBasis, shownErase, medicationHistory, revealCell = null,
}: InputPanelProps) {
  const { stage: formStage, reached, fullForm, aboutYouLow, profileLeft: onProfileLeft, answered, rested, left } = onboarding;
  const [rawInputs, setRawInputs] = useState<Record<string, string>>({});
  const [unreadable, setUnreadable] = useState<Record<string, string>>({});
  const read = (field: string, text: string) => {
    const metric = FIELD_METRIC_MAP[field]!;
    const typed = metricNumberText(metric, text, fieldUnit(field)), number = readNumericCell(typed);
    const refused = (field === 'heightCm' ? text : typed) !== '' && number === undefined; // a space does not clear a height
    setUnreadable(prev => ({ ...prev, [field]: refused ? (hasNumericSyntax(typed) && commaQuestion(typed)) || ENTER_A_NUMBER : '' }));
    return { number, refused };
  };
  // An earlier PSA must not save while the box holds text it cannot read. Its number is gone by this render,
  // so this commits an empty row, which withdraws the waiting one.
  useEffect(() => { if (unreadable.psa && hasApiResponse) onPsaCommit(false); }, [unreadable.psa]);
  const [psaErase, setPsaErase] = useState(shownErase);
  if (psaErase !== shownErase) {
    setPsaErase(shownErase);
    setRawInputs(prev => Object.fromEntries(Object.entries(prev).filter(([field]) => field !== 'psa' && !unreadable[field])));
    setUnreadable({});
  }
  // One auto-advance instance per TARGET, so a new keystroke on any source
  // field cancels a pending advance to that target.
  const advanceToWeight = useAutoAdvance();
  const advanceToMyHealth = useAutoAdvance(true);
  const weightRef = useLeaveField(left); // the weight's box or matrix cell (one shows): leaving it ends a landing (US-62 AC25b)
  const settleOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') rangeWait.settle(); };

  /** Prevent scroll wheel from changing number input values. */
  const blurOnWheel = (e: React.WheelEvent<HTMLInputElement>) => e.currentTarget.blur();

  /** Get effective unit system for a field (override or global default). */
  const fieldUnit = (field: string): UnitSystem => unitOverrides[field] ?? unitSystem;

  // ── My data, phone and desktop (US-62 AC8-AC12) ──
  // Rows replace the grids, which stay mounted but hidden: their drafts, the
  // chat's prefill (US-16 AC2) and the save before an upload all keep working.
  // "All results as a table" shows them; so does a chat edit that filled one.
  const rowCtx = useMemo<RowContext>(() => ({
    unitOf: m => (m === 'lpa' ? lpaUnit : unitOverrides[METRIC_TO_FIELD[m]] ?? unitSystem),
  }), [lpaUnit, unitOverrides, unitSystem]);
  // My data's view state: the open value page, its history entry and the table (lib/useValuePage).
  const panelRef = useRef<HTMLDivElement>(null);
  const [sheet, sendSheet] = useReducer(sheetTransition, { kind: 'closed' });
  const { dispatchSheet: send, reading, openReading, pageShown, tableShown, openPage, switchPage, closePage, drop, showTable, pageDirty, panelMessages } =
    useValuePage(revealCell, panelRef, sendSheet, shownErase);
  // The value page's history, one array until the vitals or blood test lists change, so its chart is not drawn again (US-62 AC10c).
  const pageHistory = useMemo(() => [...vitalsHistory, ...bloodTestHistory], [vitalsHistory, bloodTestHistory]);
  // A grid's typed text not yet saved, valid or not (the plan and the chat
  // read none of it, and an upload saves it first): where the grids sit
  // hidden under the rows, each card says so and opens the table
  // (US-62 AC11). Each grid reports what it keeps.
  const [draftedVitals, setDraftedVitals] = useState(false);
  const [draftedBlood, setDraftedBlood] = useState(false);
  const unsavedCue = (shown: boolean) => !tableShown && shown && (
    <button type="button" className="md-unsaved" onClick={() => showTable(true)}>Unsaved values: review</button>
  );
  const aboutCardProps = useAboutCardMove(aboutYouLow, onProfileLeft, panelRef);
  // Something is on record (height and weight, or more): the sex question and the storage notice (US-09 AC5).
  const valueShown = fullForm || reached >= 2;
  // The onboarding asks the weight beside the height (US-62 AC13). A weight
  // typed there stays there for this visit, so the whole form opening, or the
  // weight cleared to retype, never moves the field being typed in; the
  // vitals then leave it out. Otherwise it joins the vitals' rows when the
  // whole form opens, shown once, and sex sits beside the height.
  // The birth year's field, once shown, stays while the birth question does:
  // a year cleared to retype keeps its field, whatever the stage. The
  // question going (an erase) starts it again. Both are one state (health-core
  // form-places), moved here in render: each place is decided from this
  // render's values, as the fields draw.
  const birthShown = fullForm || reached >= 3;
  const places = useRef(FORM_PLACES_START);
  places.current = placeFields(places.current, {
    aboutYouLow, fullForm, birthShown, weightGiven: inputs.weightKg !== undefined, birthGiven: !!(inputs.birthMonth || inputs.birthYear),
  });
  const weightInProfile = weightBesideHeight(places.current);
  const sexInRow = fullForm && !weightInProfile;

  const heightPair = useHeightPair(inputs.heightCm, unitSystem, shownErase);

  const toStored = (field: string, number: number | undefined) =>
    (number === undefined ? undefined : toCanonicalValue(FIELD_METRIC_MAP[field]!, number, fieldUnit(field)));

  const toDisplay = (field: string, siValue: number | undefined): string => {
    if (siValue === undefined) return '';
    const metric = FIELD_METRIC_MAP[field];
    if (!metric) return String(siValue);
    const fu = fieldUnit(field);
    const display = fromCanonicalValue(metric, siValue, fu);
    const dp = UNIT_DEFS[metric].decimalPlaces[fu];
    const rounded = parseFloat(display.toFixed(dp));
    return String(rounded);
  };

  const range = (field: string): { min: number; max: number } => {
    const metric = FIELD_METRIC_MAP[field];
    if (!metric) return identityFieldRange(field) ?? { min: 0, max: 999 };
    return getDisplayRange(metric, fieldUnit(field));
  };

  // US-02 AC9: the field being typed in keeps its range error back while more
  // digits could still fix it ("19" on the way to 190); leaving the field or
  // pressing Enter shows it. Display only: what saves is unchanged.
  const rangeWait = useRangeWait();
  // Held only while the field still shows the text typed: a unit switch or a
  // chat fill shows another number, judged at once (N7). The feet and inches
  // pair reformats as it is typed, so it is held by key alone.
  const shownText = (field: string) => field === 'heightCm' && unitSystem !== 'si'
    ? undefined
    : rawInputs[field] ?? String(inputs[field as keyof HealthInputs] ?? '');
  const errors = Object.fromEntries(Object.entries(allErrors).filter(([field]) => !rangeWait.waits(field, shownText(field))));
  const typeIn = (field: string, raw: string) => rangeWait.typed(field, raw, mayStillFit(raw, range(field).min, range(field).max));
  const form: FormKit = { inputs, rawInputs, setRawInputs, errors, updateField, read, unreadable, range, typeIn, blurOnWheel, settleOnEnter, autoSaveGate: hasApiResponse, rangeWait };

  /** A saved value as shown, a printed limit with its symbol (US-12 AC20). */
  const savedText = (field: string, m: ApiMeasurement): string => {
    const metric = FIELD_METRIC_MAP[field];
    return metric && m.comparator ? formatValue(metric, m.value, fieldUnit(field), m.comparator) : toDisplay(field, m.value);
  };

  /** A field's latest saved value, and its text in the person's unit: "82 kg". */
  const savedOf = (field: string) => { const metric = FIELD_METRIC_MAP[field], previous = metric ? previousMeasurements.find(m => m.metricType === metric) : undefined;
    return { previous, shown: metric && previous ? `${savedText(field, previous)} ${getDisplayLabel(metric, fieldUnit(field))}` : '' }; };

  // Blood-test fields are committed via BloodTestTimeline's own Save button,
  /** Check if a field has a previous saved measurement. */
  const hasPreviousValue = (field: string): boolean => {
    const metric = FIELD_METRIC_MAP[field];
    return !!metric && previousMeasurements.some(m => m.metricType === metric);
  };

  /** A screening date: one select of whole months, each choice one write (US-06 AC16); none before `min` (US-07 AC1j). */
  const renderScreeningDateInput = (scr: ScreeningInputs, key: string, label: string, options?: { futureOnly?: boolean; min?: string }) => {
    const value = readScreening(scr, key);
    const { extra, groups } = monthOptions({ when: options?.futureOnly ? 'future' : 'past', today: localDay(new Date()), stored: value, min: options?.min });
    return (
      <div className="health-field">
        <label htmlFor={key}>{label}</label>
        <select id={key} className="month-select" value={value} onChange={(e) => writeScreening(scr, key, e.target.value)}>
          <option value="">Month and year</option>
          {extra && <option value={extra.value}>{extra.label}</option>}
          {groups.map(g => (
            <optgroup key={g.year} label={g.year}>
              {g.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
    );
  };

  // About you's fields: the onboarding's boxes and, low, the rows' editors (AboutYou.tsx).
  const heightField = (
    <HeightField form={form} pair={heightPair} unitSystem={unitSystem} erase={shownErase}
      toDisplay={toDisplay} toStored={toStored}
      // Only to a weight box on screen: a record with data but no weight shows a Weight row instead.
      mayAdvanceToWeight={weightInProfile && inputs.weightKg === undefined && !hasPreviousValue('weightKg')} advanceToWeight={advanceToWeight}/>
  );
  const sexField = <SexField form={form} aboutYouLow={aboutYouLow}/>;
  const birthFields = (
    <BirthFields form={form} yearShown={places.current.year.phase === 'shown'}
      // The year's answer, leaving and rest, for the landing (Brad 2026-11-02, US-62 AC25b).
      onYearAnswered={answered && (() => answered('birthYear'))} onYearLeft={left}
      onYearComplete={rested && (() => requestAnimationFrame(rested))}/>
  );

  // ── Section render functions (shared closure state, not separate components) ──

  // data-unit-control="all": a press here closes every open saved-value editor
  // unsaved (US-05 AC2, US-04 AC1). Its click switches the units (hooks/useUnits).
  const unitPill = (
    <button
      type="button"
      className="unit-toggle-pill"
      data-unit-control="all"
      title={`Switch to ${unitSystem === 'si' ? 'US (in, lbs, mg/dL)' : 'Metric (cm, kg, mmol/L)'}`}
      aria-label={`Switch units. Current: ${unitSystem === 'si' ? 'Metric' : 'US'}`}
    >
      {unitSystem === 'si' ? 'Metric' : 'US'}<span className="unit-pill-detail">{unitSystem === 'si' ? ' (kg, cm, mmol/L)' : ' (in, lbs, mg/dL)'}</span>
    </button>
  );

  const renderProfile = () => (
    <>
      <section className="health-section">
        <div className="hr-section-card-header">
          <h3 className="health-section-title">
            <SectionIcon section="aboutYou"/>{aboutYouLow ? 'About you' : 'Starting info'}
          </h3>
          <div className="basic-info-units">
            <span className="basic-info-units-label">Units</span>
            {unitPill}
          </div>
        </div>

        <div className="prefill-fields-wrapper">
          {/* The onboarding, one question at a time (US-62 AC13): height and
              weight, then sex, then the birth date. Each answer saves. Every
              slot keeps its place as the form opens, so a field being typed
              in is never remounted under the cursor. */}
          {aboutYouLow ? (
            <AboutRows form={form} allErrors={allErrors} unitSystem={unitSystem} planAge={planBasis?.age}
              editors={{ height: heightField, sex: sexField, birth: birthFields, alcohol: <AlcoholField form={form}/> }}/>
          ) : (
            <>
              <div className="sex-height-row">
                {heightField}
                {weightInProfile && <LongitudinalField config={WEIGHT_FIELD} form={form} savedOf={savedOf} formStage={formStage} onToggleFieldUnit={onToggleFieldUnit}
                  fieldUnit={fieldUnit} weightRef={weightRef} toDisplay={toDisplay} toStored={toStored} rested={rested} answered={answered}
                  advanceToMyHealth={advanceToMyHealth} hasApiResponse={hasApiResponse} scheduleLongitudinalSave={scheduleLongitudinalSave} flushLongitudinalSave={flushLongitudinalSave}/>}
                {sexInRow && sexField}
              </div>
              {weightInProfile && rawInputs.weightKg === '' && <WeightStillCounts {...savedOf('weightKg')} onOpen={openPage}/>}
              {!sexInRow && valueShown && <div className="stage-reveal profile-step">{sexField}</div>}
              {birthShown && <div className="stage-reveal profile-step">{birthFields}</div>}
            </>
          )}
          {!fullForm && (
            <p className="field-hint-attention field-hint-attention--centered">
              {formStage === 1 ? 'Enter your height and weight, then more fields will appear.' : 'Fill in the above, then more fields will appear.'}
            </p>
          )}
        </div>
      </section>
    </>
  );

  // One move for both blood-test matrices: their headers pick it, the panel sits between them (US-04 AC5).
  const move = useMoveTest({ api: moveTest, unitSystem, unitOverrides, bloodTestHistory, labValues });

  /** Send one screening answer and the clears it implies, in order (health-core's rules). */
  const writeScreening = (scr: ScreeningInputs, key: string, value: string) => {
    for (const [k, v] of screeningWrites(scr, key, value)) if (onScreeningChange(k, v) === false) return;
  };

  const renderScreening = (section: FormSection, psaDue?: string) => {
    const props = { screenings, section, writeScreening, renderScreeningDateInput };
    return section.id === 'bone-density' ? <BoneDensity {...props}/> :
      <ScreeningQuestions {...props} psaDue={psaDue} form={form} onScreeningChange={onScreeningChange}
        openPsa={from => openPage({ kind: 'core', metric: 'psa' }, from)}
        psaDate={psaDate} onPsaDateChange={onPsaDateChange} onPsaCommit={onPsaCommit} bloodTestHistory={bloodTestHistory}/>;
  };

  const aboutCard = (
    <div key="about" {...aboutCardProps} className={`section-card about-card${aboutYouLow ? ' md-about-you' : ''}`}>
      {renderProfile()}
    </div>
  );

  const addTest = onLabValueAdded && <AddLabTest onAdded={onLabValueAdded} labValues={labValues}
    coreValues={bloodTestHistory} onCorrect={onCorrectValue} savePsa={offersPsa ? onSaveBloodTestBatch : undefined}/>;
  // Asked in one place at a time: the open Lp(a) page, the open table, or under the Cholesterol rows.
  // No element until there is a result to ask about, so the Cholesterol card keeps its memo. Then it stays, to say the last answer.
  const [lpaAsked, setLpaAsked] = useState(false);
  if (!lpaAsked && lpaRowsToCheck(bloodTestHistory, unitSystem).length > 0) setLpaAsked(true);
  const lpaCheck = (waiting: boolean, onPage = false) => lpaAsked && onCorrectValue && <LpaChecks rows={bloodTestHistory} unitSystem={unitSystem} onCorrect={onCorrectValue} waiting={waiting} onPage={onPage}/>;
  const panel = children({
    panelRef, messages: panelMessages, aboutCard, aboutYouLow, unitPill, fullForm, planReady: !!planBasis,
    sheet, send, pageOpen: !!pageShown,
    applePage: pageShown?.kind === 'appleHealth' ? { key: pageShown.key, close: closePage, drop } : null,
    reading: reading && { reader: <LibraryRoute id={reading.id} back={closePage}/>, back: closePage },
    renderPage: (tiles, tilePages, egfrPage, testDates) => <>
      {pageShown && pageShown.kind !== 'appleHealth' && <div hidden={!!reading} onKeyDown={e => {
        if (sheet.kind === 'released' && e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) closePage();
      }}>
        <ValuePage testDates={testDates} onToggleFieldUnit={onToggleFieldUnit} key={JSON.stringify(pageShown)} subject={pageShown} history={pageHistory} medicationHistory={medicationHistory} labValues={labValues}
                 ctx={rowCtx} tiles={tiles} tilePages={tilePages} egfrPage={egfrPage} onSave={onSaveBloodTestBatch} onCorrect={onCorrectValue} onLabAdded={onLabValueAdded} onClose={closePage} onOpen={switchPage} dirtyRef={pageDirty} onWeightAnswered={answered && (() => answered(null))} lpaCheck={waiting => lpaCheck(waiting, true)}/>
      </div>}
    </>,
    rows: { open: openPage, withoutWeight: weightInProfile },
    vitalsCue: unsavedCue(draftedVitals),
    bloodCue: unsavedCue(draftedBlood),
    lpaCheck: !pageShown && !tableShown && lpaCheck(false),
    tableShown,
    showTable,
    // The grids stay mounted, hidden under the rows: their drafts, the chat's
    // prefill (US-16 AC2) and the save before an upload keep working (US-62 AC11).
    table: (
      <MyDataTable addTest={addTest} tableShown={tableShown} asksLpa={tableShown && !pageShown} showTable={showTable} move={move} setDraftedVitals={setDraftedVitals} setDraftedBlood={setDraftedBlood}
        formStage={formStage} answered={answered} rested={rested} weightRef={weightRef} weightInProfile={weightInProfile}
        vitalsHistory={vitalsHistory} unitSystem={unitSystem} onSaveBloodTestBatch={onSaveBloodTestBatch} onCorrectValue={onCorrectValue}
        unitOverrides={unitOverrides} onToggleFieldUnit={onToggleFieldUnit} startUnitOf={startUnitOf}
        vitalsPrefillRef={vitalsPrefillRef} vitalsFlushRef={vitalsFlushRef} bloodTestHistory={bloodTestHistory} onUnitSwitch={onUnitSwitch}
        isSavingLongitudinal={isSavingLongitudinal} setShowUploadModal={fullForm ? undefined : setShowUploadModal} hasApiResponse={hasApiResponse}
        bloodTestFlushRef={bloodTestFlushRef} bloodTestPrefillRef={bloodTestPrefillRef} labValues={labValues}/>
    ),
    addTest,
    saveMedicine: onMedicationChange,
    screening: renderScreening,
    supplements: (view, menu) => <SupplementsSection view={view} menu={menu} supplements={supplements} onSupplementChange={onSupplementChange} onSupplementDelete={onSupplementDelete}/>,
  });
  return <ReadingContext.Provider value={openReading}>{panel}</ReadingContext.Provider>;
}
