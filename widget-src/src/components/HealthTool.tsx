import { useState, useEffect, useMemo, useCallback, useRef, type ReactNode } from 'react';
import { gradingOf } from '@roadmap/health-core/row-grade';
import { getValidationErrors, convertValidationErrorsToUnits, inputRangeFault } from '@roadmap/health-core/validation';
import { withLabEgfr, labEgfrOf } from '@roadmap/health-core/plan';
import { planFromInputs } from '@roadmap/health-core/plan-from-inputs';
import type { AlcoholAnswer, HealthInputs } from '@roadmap/health-core/types';
import type { UnitSystem } from '@roadmap/health-core/units';
import { LONGITUDINAL_FIELDS, METRIC_TO_FIELD, medicationsToInputs, mergeLongitudinalInputs, screeningsToInputs, computeFormStage, weightStepOpen } from '@roadmap/health-core/mappings';
import { localDay, dayOf } from '@roadmap/health-core/merge';
import type { BloodTestPrefillFn } from './BloodTestTimeline';
import type { VitalsPrefillFn } from './StartingInfoVitals';
import type { LatestMeasurementsResult } from '../lib/api-types';
import { InputPanel } from './InputPanel';
import { usePlanView } from './ResultsPanel';
import { OpenEvidenceContext } from './PlanCards';
import { DeleteData, MyHealth, type FormSlots } from './MyHealth';
import { revealAndFocus } from '../lib/reveal';
import { medicineInputs, planForms } from '@roadmap/health-core/plan-forms';
import { ChatEmbed } from './ChatEmbed';
import { FloatingChat } from './FloatingChat';
import type { UploadOpen } from './UploadModal';
import { UploadShell } from './UploadShell';
import { closeUploadShell, pressUpload, useUploadLoad } from '../lib/upload-loader';
import { useIsMobile, useIsWideDesktop } from '../lib/useIsMobile';
import { BottomTabBar, panelDomId, tabDomId, type TabId } from './BottomTabBar';
import {
  getInitialInputsSync,
  getEraseIdentity,
  loadLatestMeasurementsSync,
  getBackendKind,
} from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { useRecordState } from '../hooks/useRecordState';
import { useOnboarding } from '../hooks/useOnboarding';
import { useErase } from '../hooks/useErase';
import { useProfileSave } from '../hooks/useProfileSave';
import { useListSaves } from '../hooks/useListSaves';
import { useRecordReads } from '../hooks/useRecordReads';
import { useRecordApply } from '../hooks/useRecordApply';
import { useTabs } from '../hooks/useTabs';
import { useUnits } from '../hooks/useUnits';
import { useLongitudinalSave } from '../hooks/useLongitudinalSave';
import { useFirstRead, useRecordEdits, usePageHideStage, useForgetRecord } from '../hooks/usePageRecord';
import { useChatPrefetch, useRevealCell, useChatSectionProps, type ChatPrefetch } from '../hooks/usePageChat';
import { useUnreadable, useOpenEvents } from '../hooks/usePageEvents';
import { usePlanRows } from '../hooks/usePlanRows';
import { useSettingsPlace } from '../hooks/useSettingsPlace';
import { useChatEdits } from './ChatEdits';

/** The onboarding's answers (US-62 AC13): only an edit to one of them counts as a step. */
const ONBOARDING_FIELDS: ReadonlyArray<keyof HealthInputs> = ['heightCm', 'weightKg', 'sex', 'birthMonth', 'birthYear'];
const LANDING_FIELDS: ReadonlyArray<keyof HealthInputs> = ['weightKg', 'birthYear'];
const NO_ERRORS: Record<string, string> = {};

export function HealthTool({ syncControl, remindersSection, storageBar, saveAlert, syncAlert }: {
  syncControl?: (ctx: { hasData: boolean; attention: boolean }) => ReactNode;
  remindersSection?: ReactNode;
  /** US-09 AC30: the Sign in button, in the input column's header. */
  storageBar?: ReactNode;
  /** On a phone, where the storage button is in the Account tab (US-62 AC34): US-01 AC5's
   *  "Could not save on this device" atop My health and Chat, and a reconnect or waiting save atop My health. */
  saveAlert?: ReactNode;
  syncAlert?: ReactNode;
} = {}) {
  // The store is ready before render, so returning users see their saved prefill immediately.
  const [inputs, setInputs] = useState<Partial<HealthInputs>>(getInitialInputsSync);
  const inputsRef = useRef(inputs);
  inputsRef.current = inputs;
  // The record, read once at mount, so a returning user resumes at their step
  // with no flash of step 1 (US-62 AC13); the first load reuses it.
  const mountRead = useRef<{ erase: string; result: LatestMeasurementsResult | null } | null | undefined>(undefined);
  if (mountRead.current === undefined) mountRead.current = { erase: getEraseIdentity(), result: loadLatestMeasurementsSync() };
  // The screen's copy of the record: replaced by a re-read, emptied by an erase (hooks/useRecordState).
  const {
    previousMeasurements, history, bloodTestHistory, vitalsHistory, documentHistory, labValueHistory, medications, screenings, supplements,
    setPreviousMeasurements, setHistory, setLabValueHistory,
    applyLists, clearForErase, patchMedication, patchScreening, patchSupplement, stopSupplement, dropDocument,
  } = useRecordState(mountRead.current?.result);

  // Filled by each matrix with its commit, so a lab upload commits both
  // drafts before its own save (US-03 AC5).
  const bloodTestFlushRef = useRef<(() => Promise<void>) | null>(null);
  const vitalsFlushRef = useRef<(() => Promise<void>) | null>(null);
  // Filled by BloodTestTimeline so the chatbot can inject a value into a
  // blood-test cell (highlighted, for the user to Save).
  const bloodTestPrefillRef = useRef<BloodTestPrefillFn | null>(null);
  // Filled by StartingInfoVitals ONLY when the vitals matrix is mounted
  // (returning users). Its presence is the routing signal: a chatbot vitals
  // edit flashes the matrix cell when set, else falls back to the plain field.
  const vitalsPrefillRef = useRef<VitalsPrefillFn | null>(null);
  // The unit a first-time weight or waist was typed in, in its field or to
  // the chat, beside the value it gave: a unit switch before the save leaves
  // "changes nothing" asked in that unit (US-03 AC3). It holds only while
  // the form holds that value. The journey redesign deletes it: it rebuilds
  // these fields on the matrices' draft model.
  const typedIn = useRef<Partial<Record<keyof HealthInputs, { value: unknown; unit: UnitSystem }>>>({});
  const [showUploadModal, setShowUploadModal] = useState<UploadOpen>(false);
  // The upload window's code, a lazy chunk loaded on an upload control's intent or press (US-12 AC34).
  const uploadLoad = useUploadLoad(useCallback((opener: HTMLElement | null) => setShowUploadModal({ opener }), []));
  // The controls only open the window; HealthTool's own onClose hides it.
  const openUpload = useCallback((open: UploadOpen) => { if (open) pressUpload(open.opener); }, []);
  const [floatingChatOpen, setFloatingChatOpen] = useState(false);
  const [chatPrefetch, setChatPrefetch] = useState<ChatPrefetch | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null), readyTitleRef = useRef<HTMLHeadingElement>(null); // My health's, for the landings' focus
  // The unit system and each field's own unit (hooks/useUnits, US-05); the record's, held while a field has the focus (health-core's units-machine).
  const { unitSystem, unitOverrides, startUnitOf, metricUnitOverrides, handleToggleFieldUnit, setFieldUnit, onSwitch, record: units } = useUnits(setInputs, rootRef);

  // The page's reads of the record: the values, both matrices, the lab rows (hooks/useRecordReads).
  const { reloadValues, refreshLabValues } = useRecordReads({ setPreviousMeasurements, setHistory, setLabValueHistory });
  // The lab rows (AdditionalLabRows shows them under the matrix, US-21): the mount's read
  // already holds them, so read again only when the upload modal opens or closes (its review
  // matrix dedups against them).
  useEffect(() => {
    if (!mountRead.current) void refreshLabValues();
  }, [showUploadModal, refreshLabValues]);

  // The erase the screen shows, and this tab's own erase (hooks/useErase.ts).
  // The chat's banners (a profile proposal, a medication Undo) go when the
  // screen moves to another erase, this tab's or another device's, even with
  // post-erase rows. A re-read that brings no erase keeps them. A refused save re-reads the record the store holds (US-34 AC4).
  const { store: eraseStore, shownErase, loaded, heard, unreachable, firstReadFailed: readFailed, erasing: isDeleting, eraseUnshown, writeRefused, eraseAll } = useErase({
    clearDrafts: () => clearChatEdits(), forget: () => forgetRecord(), reread: reason => { void rereadRecord(reason); }, // declared below
    shows: id => showErase(id), spend: () => clearAnswered(true),
  });
  // The record shown, at load and on every whole re-read, and another writer's change held behind an edit (hooks/useRecordApply).
  const { showRecord, signal: rereadRecord, ownSave, shows: showErase, settled: profileSettled, firstReadShown, firstReadFailed } = useRecordApply({
    setInputs, reloadValues, applyLists, units, erase: eraseStore,
    later: () => ({ markSaved, flushPendingSave, flushListSaves, profileForm, clearAnswered, savedProfile }), // declared below
  });
  // The medication, screening and supplement saves (hooks/useListSaves).
  const {
    handleMedicationChange, handleScreeningChange, handleSupplementChange, handleSupplementDelete,
    flushListSaves, dropListSaves, medicationWaiting,
  } = useListSaves({ patchMedication, patchScreening, patchSupplement, stopSupplement }, writeRefused);

  useFirstRead({ mountRead, eraseStore, showRecord, setPreviousMeasurements, setHistory, labValueHistory, firstReadShown, firstReadFailed });

  // Effective inputs for results calculation: form inputs, then a fallback
  // to previousMeasurements, which the data layer has already reduced to the
  // newest active row per metric (US-07 AC4) — so the first match here IS
  // the latest. A grid's draft is not read: a value drives the plan once it
  // is saved (US-03 AC6, Brad 2026-11-13).
  // A chat waist or pressure sent before the whole form opens waits in
  // `inputs` for the grid (ChatEdits' hand-over), unconfirmed: it drives
  // neither the plan nor the chat, which is built from the plan's inputs
  // (US-16 AC1, H72).
  const confirmed = useMemo((): Partial<HealthInputs> => {
    const { waistCm: _waist, systolicBp: _sys, diastolicBp: _dia, ...rest } = inputs;
    return rest;
  }, [inputs]);
  const effectiveInputs = useMemo(
    () => mergeLongitudinalInputs(confirmed, previousMeasurements),
    [confirmed, previousMeasurements],
  );

  // The day of the value the plan reads for a field: one typed with no day
  // counts as today's (null); else the saved row's.
  const inputDay = useCallback((field: keyof HealthInputs, metric: string) => {
    const saved = previousMeasurements.find((m) => m.metricType === metric);
    return confirmed[field] !== undefined || !saved ? null : dayOf(saved.recordedAt);
  }, [confirmed, previousMeasurements]);

  // What the plan and the chat read: the inputs with the lab's printed eGFR
  // when it is newer than the creatinine or from its day (US-07 AC7).
  const labEgfr = useMemo(() => labEgfrOf(labValueHistory), [labValueHistory]);
  const planInputs = useMemo(
    () => withLabEgfr(effectiveInputs, inputDay('creatinine', 'creatinine'), labEgfr, localDay(new Date())),
    [inputDay, effectiveInputs, labEgfr],
  );

  // The form is the onboarding (US-62 AC13): the first answer the record
  // lacks. The chatbot embed reads the same rule. What the person has
  // unlocked on this record (`reached`) sets the form, About you, the weight's
  // place and the floating chat; a record holding more than the four answers
  // opens the whole form at once, the missing questions at the top (US-01
  // AC3). The chats' wording follows the stage itself.
  const formStage = useMemo(
    () => computeFormStage(effectiveInputs, previousMeasurements),
    [effectiveInputs, previousMeasurements],
  );
  const onboarding = useOnboarding(formStage, {
    saved: previousMeasurements, medications, screenings, supplements, documents: documentHistory, labValues: labValueHistory,
  }, loaded, shownErase, () => landOnMyHealth()); // declared below
  // Stable callbacks: the record's re-reads above (useRecordApply's `later`) call them after the first commit.
  const {
    reached, epoch, fullForm, aboutYouLow, planReady,
    answered, chatWeight, rested, left, clearAnswered, profileLeft, dismissPlanReady: leavePlanReady,
  } = onboarding;
  const dismissPlanReady = useCallback(() => {
    leavePlanReady();
    titleRef.current?.focus({ preventScroll: true }); // the focus stays on the page, not lost with the button
  }, [leavePlanReady]);
  // An erase closes the floating chat: its conversation belongs to the old record.
  useEffect(() => { setFloatingChatOpen(false); }, [epoch]);

  useChatPrefetch(reached, epoch, chatPrefetch, setChatPrefetch);

  // The profile's save: height, sex, the birth date, the unit system (hooks/useProfileSave).
  const { flushProfile, profileTimer, markSaved, savedProfile, profileForm, birthRefused, clearBirthRefused } = useProfileSave({
    inputs, inputsRef, setInputs, loaded, onSettled: profileSettled, writeRefused, units,
  });

  const { handleCorrectValue, moveTest } = useRecordEdits(ownSave);

  // The form's vitals' and the PSA's save, queued and debounced (hooks/useLongitudinalSave).
  const {
    handleSaveLongitudinal, scheduleLongitudinalSave, flushLongitudinalSave, commitPsa, stagePendingSave,
    cancelPendingSave, flushPendingSave, isSavingLongitudinal, psaDate, setPsaDate,
  } = useLongitudinalSave({
    inputs, setInputs, history, unitOverrides, unitSystem, reread: ownSave,
    flushPendingProfileSave: flushProfile, typedIn,
  });
  usePageHideStage({ stagePendingSave, profileTimer, flushListSaves });

  // A lab upload starts: both matrices commit their drafts, then the fields
  // save (US-03 AC5), before any file is read.
  const handleUploadStart = useCallback(async () => {
    for (const commit of [bloodTestFlushRef.current, vitalsFlushRef.current]) {
      try { await commit?.(); }
      catch { /* best-effort: the next save still runs */ }
    }
    await handleSaveLongitudinal();
  }, [handleSaveLongitudinal]);

  const { unreadable, unreadableLine } = useUnreadable();

  // Calculate results using effective inputs (form + fallback to previous)
  const { results, isValid, validationErrors, planBasis } = useMemo(() => {
    // The plan needs a height; what needs sex waits for it (US-07 AC8).
    if (!planInputs.heightCm) {
      return { results: null, isValid: false, validationErrors: null, planBasis: null };
    }

    // computePlan's own steps from inputs on (US-30 AC10): validate, strip, calculate, and the basis the form
    // follows (US-06 AC5). One instant for the plan's cards and the screening questions (US-23 AC6c).
    const now = new Date();
    const plan = planFromInputs({
      inputs: planInputs, unitSystem, medications: medicationsToInputs(medications),
      screenings: screeningsToInputs(screenings, now), psaRows: history, unitOverrides: metricUnitOverrides, now,
    });
    // Convert error messages to user's unit system (e.g., "20 kg" → "44 lbs")
    const { errors } = plan.validation;
    const validationErrors = errors ? convertValidationErrorsToUnits(getValidationErrors(errors), unitSystem) : null;
    return { results: plan.results, isValid: !!plan.results, validationErrors, planBasis: plan.basis };
  }, [planInputs, unitSystem, medications, screenings, history, metricUnitOverrides]);

  const errors = validationErrors ?? NO_ERRORS; // the field errors, in the commit that made them

  // US-07 AC6: the form withholds its adult readings from a known minor by the
  // validated birth year and month alone, with or without a plan (Codex R1:
  // with no height or sex the blood-test matrix still shows). One object per
  // answer, so the review's memo cells keep it (health-core gradingOf, US-62 AC48).
  const grading = gradingOf(effectiveInputs, new Date());

  // Mobile tab state
  const isMobile = useIsMobile();
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;
  const isWideDesktop = useIsWideDesktop(1200);
  const floatingChat = !isMobile && !isWideDesktop && reached === 4;
  // The phone's three tabs, each keeping its own scroll (hooks/useTabs, US-20 AC6).
  const { activeTab, selectTab, tabIds, chatCardRef, tabBarRef } = useTabs(rootRef, isMobile);

  const sectionsRef = useOpenEvents({ isMobile, results, fullForm, activeTab });

  const { sex, tiles, series, egfrCurrent } = usePlanRows({ inputs, results, unitSystem, metricUnitOverrides, history, labValueHistory, planInputs });

  const [revealCell, setRevealCell] = useRevealCell(isMobileRef, tabIds);

  const forgetRecord = useForgetRecord({ setInputs, clearForErase, cancelPendingSave, profileTimer, markSaved, dropListSaves, units });

  // One field's new value, from the form or the chat. A weight or waist keeps the unit its caller converted it from
  // (typedIn). One update per field, so several made at once all land (US-16 AC1). The weight and year fields report
  // their own answers (US-62 AC25b). A chat weight answers nothing here: chatWeight (ChatEdits.tsx, AC31a) is its only
  // reporter, box and grid alike (H54), so any new fromChat weight caller must call it.
  const handleInputChange = useCallback(<K extends keyof HealthInputs>(field: K, value: HealthInputs[K] | undefined, unit?: UnitSystem, fromChat = false) => {
    if (ONBOARDING_FIELDS.includes(field) && (fromChat ? field !== 'weightKg' : !LANDING_FIELDS.includes(field))) answered(null); // US-62 AC13: an answer given in this tab
    if (unit) typedIn.current[field] = { value, unit };
    // The user's own sex or height outranks a chat proposal for it (US-16 AC2).
    if (field === 'sex' || field === 'heightCm') dropProfileProposal();
    if (field === 'birthYear' || field === 'birthMonth') clearBirthRefused();
    setInputs(prev => ({ ...prev, [field]: value }));
  }, []);
  // US-60: the plan card's answer saves as a profile field, as About you's
  // Alcohol row does. Its usage signal is the name alone, never the answer
  // (whether someone drinks is health information), and only from the card.
  const handleAlcoholAnswer = useCallback((answer: AlcoholAnswer) => {
    trackProductEvent('alcohol_question_answered');
    handleInputChange('alcohol', answer);
  }, [handleInputChange]);

  // Settings (US-62 AC24): the person button opens them in My health's place.
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Edits the chat proposes, routed to the form (components/ChatEdits). The
  // hand-off: on a phone the form's tab opens, and Settings, which cover the
  // field, close (US-62 AC11).
  const showForm = useCallback(() => {
    if (isMobileRef.current) selectTab('health');
    setSettingsOpen(false);
  }, [selectTab]);
  const { chatEditTarget, clearChatEdits, dropProfileProposal, banners: chatEditBanners } = useChatEdits({
    medications, inputs, inputsRef, unitSystem, eraseUnshown, erasing: isDeleting, handleInputChange, handleMedicationChange,
    medicationWaiting, vitalsPrefillRef, bloodTestPrefillRef, showForm, reveal: setRevealCell, fullForm, chatWeight: () => chatWeight(weightStepOpen(previousMeasurements) && (inputsRef.current.weightKg === undefined || inputRangeFault('weightKg', inputsRef.current.weightKg) !== null)), // the step: open on the saved record, no plausible box weight (a typed save may be pending, H53)
  });

  const emailCaptureActive = SHOPIFY_SURFACE; // email capture and US-23 reminders need the Shopify server

  // The landing, which useOnboarding decides (US-62 AC25b): the focus moves to "Your plan is ready."'s
  // heading, with no jump (AC31); with no card, to My health's title (AC25, orchestrator 2026-11-06).
  // Leaving the field also lets About you go to Settings (AC12). A weight lands only on the Shopify build,
  // where it used to jump to the email box (US-22), so Pages never takes the focus from a value being
  // typed; the birth year (Brad 2026-11-02) lands on both.
  const answeredIn = useCallback((field: 'weightKg' | 'birthYear' | null) => answered(field === 'weightKg' && !emailCaptureActive ? null : field), [answered, emailCaptureActive]);
  const landOnMyHealth = useCallback(() => {
    selectTab('health');
    requestAnimationFrame(() => {
      if (readyTitleRef.current) readyTitleRef.current.focus({ preventScroll: true });
      else revealAndFocus(titleRef.current, 'start', false);
    });
  }, [selectTab]);

  // The form's medicine and screening questions (health-core plan-forms.ts, the engine's too; a target in its field's chip): US-62 AC20.
  const { hasLipidInput, hasWeightInput } = medicineInputs(effectiveInputs);
  const forms = useMemo(() => planForms({ hasLipidInput, hasWeightInput, medications: medicationsToInputs(medications), screenings: screeningsToInputs(screenings), planBasis,
    sex: inputs.sex, unitFor: (metric) => unitOverrides[METRIC_TO_FIELD[metric]] ?? unitSystem }), [hasLipidInput, hasWeightInput, medications, screenings, planBasis, inputs.sex, unitOverrides, unitSystem]);

  const plan = usePlanView({
    results, shownErase, isValid, tiles, forms, cardsShown: fullForm, // US-07 AC3: MyHealth draws the cards only then
    hasUnsavedLongitudinal: loaded && LONGITUDINAL_FIELDS.some(f => inputs[f] !== undefined),
    onSaveLongitudinal: handleSaveLongitudinal,
    showEmailCapture: emailCaptureActive,
    formStage: reached,
    // US-60 AC3: the Dismiss asks the unanswered and drinkers; a non-drinker has no card.
    // The "I still drink" line names About you, as Settings' heading does, once
    // About you sits there (aboutYouLow), the only time its rows hold the Alcohol row;
    // before that no row shows, so the line names none (US-60 AC4).
    alcoholQuestion: { answer: inputs.alcohol, onAnswer: handleAlcoholAnswer, aboutYouRow: aboutYouLow },
  });

  const { accountHost, setAccountHost, settingsShown, closeSettings, personButton } = useSettingsPlace({ settingsOpen, setSettingsOpen, isMobile, activeTab, selectTab, titleRef, isMobileRef });
  // Where the record lives (US-09): in Settings, and for a guest also at My health's foot (orchestrator
  // 2026-11-06). One place at a time: one picker. A phone's Account shows it before any data (its button
  // is the tab's one sign-in, US-62 AC34). A tab switch remounts SyncControl and shuts an open picker;
  // the chat hand-off's selectTab('health') can do that mid-pick (accepted: the lift finishes on its own).
  const storageCard = syncControl?.({ hasData: plan.planned || (isMobile && settingsShown), attention: plan.attention });

  const myHealthProps = {
    plan, tiles, series, egfrCurrent, sectionsRef, setShowUploadModal: openUpload, titleRef, readyTitleRef,
    // On My health's title line on desktop; on a phone, on the Account tab's (US-62 AC34).
    storageBar,
    personButton,
    saveAlert,
    syncAlert,
    settingsOpen: settingsShown,
    onSettingsClose: closeSettings,
    settingsHost: isMobile ? accountHost : undefined,
    // US-07 AC6: no reminders for a known minor, who is never enrolled and must see no mailing-list box.
    reminders: plan.planned && !results?.knownMinor ? remindersSection : null,
    storageCard,
    // A record exists, drawn as a plan or not, or the first read failed: Delete shows (MyHealth adds a stored chat; US-11 AC10, H114).
    recordHeld: readFailed || unreadable > 0 || Object.keys(inputs).length > 0 || [previousMeasurements, medications, screenings, supplements, documentHistory, labValueHistory].some(list => list.length > 0), isDeleting,
    onDelete: async () => {
      const outcome = await eraseAll();
      if (outcome === 'saved' || (outcome === 'retained' && isMobileRef.current)) closeSettings();
    },
    storageAtFoot: getBackendKind() === 'local',
    onPlanReadyDismiss: planReady ? dismissPlanReady : undefined,
    healthDocuments: documentHistory, onDocumentDeleted: dropDocument,
  };
  // The reasons open on screen are the PDF's too (US-62 AC28).
  const myHealth = (form: FormSlots) => (
    <OpenEvidenceContext.Provider value={plan.evidence}><MyHealth form={form} {...myHealthProps}/></OpenEvidenceContext.Provider>
  );

  const inputPanelProps = {
    inputs,
    onChange: handleInputChange,
    errors: birthRefused ? { ...errors, birthMonth: birthRefused } : errors,
    unitSystem,
    onUnitSwitch: onSwitch,
    unitOverrides, startUnitOf,
    onToggleFieldUnit: handleToggleFieldUnit,
    previousMeasurements,
    bloodTestHistory,
    vitalsHistory,
    labValues: labValueHistory,
    // Refresh additional lab rows after a manual addition (US-21).
    onLabValueAdded: refreshLabValues,
    onSaveBloodTestBatch: handleSaveLongitudinal,
    onCorrectValue: handleCorrectValue,
    moveTest,
    medications,
    onMedicationChange: handleMedicationChange,
    screenings,
    onScreeningChange: handleScreeningChange,
    psaDate,
    onPsaDateChange: setPsaDate,
    onPsaCommit: commitPsa,
    supplements,
    onSupplementChange: handleSupplementChange,
    onSupplementDelete: handleSupplementDelete,
    scheduleLongitudinalSave,
    flushLongitudinalSave,
    isSavingLongitudinal,
    hasApiResponse: loaded,
    bloodTestFlushRef,
    vitalsFlushRef,
    bloodTestPrefillRef,
    vitalsPrefillRef,
    onboarding: { stage: formStage, reached, fullForm, aboutYouLow, profileLeft, answered: answeredIn, rested, left },
    setShowUploadModal: openUpload,
    planBasis,
    forms,
    grading,
    // On a phone a chat edit opens the grids, so the filled cell shows (US-62 AC11).
    revealCell,
  };

  const chatSectionProps = useChatSectionProps({ planInputs, unitSystem, medications, screenings, bloodTestHistory, vitalsHistory, chatPrefetch, epoch, chatEditTarget });

  // Keep the record hidden while Delete runs from this screen (US-16 AC7).
  if (unreachable || (isDeleting && loaded && heard)) {
    return (
      <div className="health-tool" data-clarity-mask="true" ref={rootRef}>
        <p role="alert">Your record did not load</p>
        {storageBar}
        {storageCard}
        <DeleteData onDelete={myHealthProps.onDelete} isDeleting={isDeleting}/>
      </div>
    );
  }

  // US-62 AC16, AC34: on a phone, three panels, My health, Chat and Account, and a bottom tab
  // bar. My health and Chat stay mounted (the form's drafts and the chat's conversation survive
  // a switch); only the active one shows. Account holds Settings, drawn by My health and kept
  // mounted (a half-typed reminder email survives a switch), inside the erase lock.
  const panel = (tab: TabId, children: ReactNode) => (
    <div className="hr-tabpanel" role="tabpanel" id={panelDomId(tabIds, tab)} aria-labelledby={tabDomId(tabIds, tab)} hidden={activeTab !== tab}>
      {children}
    </div>
  );
  const healthForm = <fieldset className="health-form-lock" disabled={isDeleting}><InputPanel {...inputPanelProps}>{myHealth}</InputPanel></fieldset>;
  const chat = (
    <div className="health-tool-chat">
      <ChatEmbed isLoggedIn={chatSectionProps.isLoggedIn} guestInputs={chatSectionProps.guestInputs} muted={formStage < 4} onProposeEdit={chatEditTarget} cardRef={chatCardRef}/>
    </div>
  );
  return (
    <div className="health-tool" ref={rootRef} data-clarity-mask="true">
      {unreadableLine && <p className="hr-unreadable-note no-print" role="status">{unreadableLine}</p>}
      {isMobile ? (
        <>
          {panel('health', healthForm)}
          {/* US-01 AC5: a refused save is said on the open tab, here too (US-62 AC34). */}
          {panel('chat', <>{saveAlert}{chat}</>)}
          {panel('account', <fieldset className="health-form-lock mh-account" disabled={isDeleting} ref={setAccountHost}/>)}
          <BottomTabBar activeTab={activeTab} onTabChange={selectTab} idPrefix={tabIds} barRef={tabBarRef} />
        </>
      ) : (
        <div className="health-tool-content">
          {/* US-62 AC16: one My health column, centred; from 1200px the chat beside it. */}
          <div className="health-tool-main">{healthForm}</div>
          {isWideDesktop && chat}
        </div>
      )}

      {/* A new erase mounts a new modal: a review read before it, hidden or
          open, would save pre-erase values into the erased record (US-16 AC2c). */}
      {(uploadLoad.kind === 'loading' || uploadLoad.kind === 'failed') && uploadLoad.shell && <UploadShell mode={uploadLoad.kind} opener={uploadLoad.shell.opener} onClose={closeUploadShell}/>}
      {uploadLoad.kind === 'ready' && <uploadLoad.code.UploadModal
        key={shownErase}
        open={!!showUploadModal} opener={showUploadModal ? showUploadModal.opener : null}
        onOpen={() => setShowUploadModal({ opener: null })}
        unitSystem={unitSystem}
        metricUnitOverrides={metricUnitOverrides}
        onSetFieldUnit={setFieldUnit}
        onComplete={() => { const read = rereadRecord('upload'); answered(null); return read; }} // an upload is an answer, after a held change is taken in
        onStart={handleUploadStart}
        onClose={() => setShowUploadModal(false)}
        age={planBasis?.screeningAge}
        sex={sex}
      />}

      {chatEditBanners}

      <FloatingChat floatingChat={floatingChat} floatingChatOpen={floatingChatOpen} setFloatingChatOpen={setFloatingChatOpen} formStage={formStage} chatSectionProps={chatSectionProps}/>
    </div>
  );
}
