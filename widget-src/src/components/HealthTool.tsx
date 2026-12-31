import { GuestContext } from '../lib/storage-notice';
import { shownOptIn } from '@roadmap/health-core/reminder-rows';
import { useLpaUnit } from '../lib/lpa-unit';
import { projectFormInputs } from '@roadmap/health-core/record-draft';
import { useContext, useState, useEffect, useMemo, useCallback, useRef, type ReactNode } from 'react';
import { knownMinorOf } from '@roadmap/health-core/calc-basic';
import { birthKept, validateHealthInputs, getValidationErrors, convertValidationErrorsToUnits, inputRangeFault } from '@roadmap/health-core/validation';
import { highPotassiumOf, labEgfrOf } from '@roadmap/health-core/plan';
import { planInputsFrom } from '@roadmap/health-core/plan-inputs';
import { planMeasures } from '@roadmap/health-core/plan-measures';
import { screeningAge } from '@roadmap/health-core/screening-rules';
import { isSex } from '@roadmap/health-core/types';
import type { AlcoholAnswer, HealthInputs } from '@roadmap/health-core/types';
import type { UnitSystem } from '@roadmap/health-core/units';
import { LONGITUDINAL_FIELDS, computeFormStage, weightStepOpen } from '@roadmap/health-core/mappings';
import type { BloodTestPrefillFn } from './BloodTestTimeline';
import type { VitalsPrefillFn } from './StartingInfoVitals';
import type { LatestMeasurementsResult } from '../lib/api-types';
import { InputPanel } from './InputPanel';
import { usePlanView } from './ResultsPanel';
import { OpenEvidenceContext } from './PlanCards';
import { MyHealth, RecordHidden, type FormSlots } from './MyHealth';
import { revealAndFocus } from '../lib/reveal';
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
  recordScreen, readableRecordSync, loadDerivedSeries,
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
import { RemovalProvider } from './RemoveValue';
import { useFirstRead, useRecordEdits, usePageHideStage, useForgetRecord } from '../hooks/usePageRecord';
import { useChatPrefetch, useRevealCell, useChatSectionProps } from '../hooks/usePageChat';
import { useUnreadable, useOpenEvents } from '../hooks/usePageEvents';

import { useSettingsPlace } from '../hooks/useSettingsPlace';
import { useChatEdits } from './ChatEdits';

const ONBOARDING_FIELDS: ReadonlyArray<keyof HealthInputs> = ['heightCm', 'weightKg', 'sex', 'birthMonth', 'birthYear'];
const LANDING_FIELDS: ReadonlyArray<keyof HealthInputs> = ['weightKg', 'birthYear'];
const NO_ERRORS: Record<string, string> = {};

export function HealthTool({ syncControl, remindersSection, storageBar, saveAlert, syncAlert }: {
  syncControl?: (ctx: { hasData: boolean; attention: boolean }) => ReactNode;
  remindersSection?: ReactNode;
  storageBar?: ReactNode;
  saveAlert?: ReactNode;
  syncAlert?: ReactNode;
} = {}) {
  const [inputs, setInputs] = useState<Partial<HealthInputs>>(getInitialInputsSync);
  const inputsRef = useRef(inputs);
  inputsRef.current = inputs;
  const mountRead = useRef<{ erase: string; result: LatestMeasurementsResult | null } | null | undefined>(undefined);
  if (mountRead.current === undefined) mountRead.current = { erase: getEraseIdentity(), result: loadLatestMeasurementsSync() };
  const {
    previousMeasurements, history, bloodTestHistory, vitalsHistory, documentHistory, labValueHistory, medications, screenings, supplements,
    setPreviousMeasurements, setHistory, setLabValueHistory,
    applyLists, clearForErase, patchMedication, patchScreening, patchSupplement, stopSupplement, dropDocument,
  } = useRecordState(mountRead.current?.result);

  const bloodTestFlushRef = useRef<(() => Promise<void>) | null>(null);
  const vitalsFlushRef = useRef<(() => Promise<void>) | null>(null);
  const bloodTestPrefillRef = useRef<BloodTestPrefillFn | null>(null);
  // Non-null only while the vitals matrix is mounted; used as the routing signal for chat vitals edits.
  const vitalsPrefillRef = useRef<VitalsPrefillFn | null>(null);
  // Use the typed unit only while the field still holds that value, even after a unit switch.
  const typedIn = useRef<Partial<Record<keyof HealthInputs, { value: unknown; unit: UnitSystem }>>>({});
  const [showUploadModal, setShowUploadModal] = useState<UploadOpen>(false);
  const uploadLoad = useUploadLoad(useCallback((opener: HTMLElement | null) => setShowUploadModal({ opener }), []));
  const openUpload = useCallback((open: UploadOpen) => { if (open) pressUpload(open.opener); }, []);
  const [floatingChatOpen, setFloatingChatOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null), readyTitleRef = useRef<HTMLHeadingElement>(null);
  const { unitSystem, unitOverrides, startUnitOf, metricUnitOverrides, handleToggleFieldUnit, setFieldUnit, onSwitch, record: units } = useUnits(setInputs, rootRef);

  const { reloadValues, refreshLabValues } = useRecordReads({ setPreviousMeasurements, setHistory, setLabValueHistory });
  useEffect(() => { if (!mountRead.current) void refreshLabValues(); }, [showUploadModal, refreshLabValues]);

  const { store: eraseStore, shownErase, loaded, recordHidden, firstReadFailed: readFailed, erasing: isDeleting, eraseUnshown, writeRefused, eraseAll } = useErase({
    clearDrafts: () => clearChatEdits(), forget: () => forgetRecord(), reread: reason => { void rereadRecord(reason); },
    shows: id => showErase(id), spend: () => clearAnswered(true),
  });
  const { showRecord, signal: rereadRecord, ownSave, shows: showErase, settled: profileSettled, firstReadShown, firstReadFailed } = useRecordApply({
    setInputs, reloadValues, applyLists, units, erase: eraseStore,
    later: () => ({ markSaved, flushPendingSave, flushListSaves, profileForm, clearAnswered, savedProfile }),
  });
  const {
    handleMedicineSave, handleMedicationChange, handleScreeningChange, handleSupplementChange, handleSupplementDelete,
    flushListSaves, dropListSaves, medicationWaiting,
  } = useListSaves({ screenings, patchMedication, patchScreening, patchSupplement, stopSupplement }, writeRefused);

  useFirstRead({ mountRead, eraseStore, showRecord, setPreviousMeasurements, setHistory, labValueHistory, firstReadShown, firstReadFailed });

  const labEgfr = useMemo(() => labEgfrOf(labValueHistory), [labValueHistory]);
  // Keep grid drafts and unconfirmed chat waist or pressure out of the plan and chat.
  const { effectiveInputs, planInputs } = useMemo(
    () => projectFormInputs(inputs, previousMeasurements, labEgfr, new Date(), highPotassiumOf(labValueHistory)),
    [inputs, previousMeasurements, labEgfr, labValueHistory],
  );

  const formStage = useMemo(
    () => computeFormStage(effectiveInputs, previousMeasurements),
    [effectiveInputs, previousMeasurements],
  );
  const onboarding = useOnboarding(formStage, {
    saved: previousMeasurements, medications, screenings, supplements, documents: documentHistory, labValues: labValueHistory,
  }, loaded, shownErase, () => landOnMyHealth());
  const {
    reached, epoch, fullForm, aboutYouLow, planReady,
    answered, chatWeight, rested, left, clearAnswered, profileLeft, dismissPlanReady: leavePlanReady,
  } = onboarding;
  const dismissPlanReady = useCallback(() => {
    leavePlanReady();
    titleRef.current?.focus({ preventScroll: true });
  }, [leavePlanReady]);
  // Close the floating chat on erase. Its conversation belongs to the old record.
  useEffect(() => { setFloatingChatOpen(false); }, [epoch]);

  const { flushProfile, profileTimer, markSaved, savedProfile, profileForm, birthRefused, clearBirthRefused } = useProfileSave({
    inputs, inputsRef, setInputs, loaded, onSettled: profileSettled, writeRefused, units,
  });

  const { handleCorrectValue, moveTest } = useRecordEdits(ownSave);

  const {
    handleSaveLongitudinal, scheduleLongitudinalSave, flushLongitudinalSave, commitPsa, stagePendingSave,
    cancelPendingSave, flushPendingSave, isSavingLongitudinal, psaDate, setPsaDate,
  } = useLongitudinalSave({
    inputs, setInputs, history, unitOverrides, unitSystem, reread: ownSave,
    flushPendingProfileSave: flushProfile, typedIn,
  });
  usePageHideStage({ stagePendingSave, profileTimer, flushListSaves });

  // Before reading any file, flush both matrix drafts, then save the fields.
  const handleUploadStart = useCallback(async () => {
    for (const commit of [bloodTestFlushRef.current, vitalsFlushRef.current]) {
      try { await commit?.(); }
      catch { /* continue so the remaining saves still run */ }
    }
    await handleSaveLongitudinal();
  }, [handleSaveLongitudinal]);

  const { unreadable, unreadableLine } = useUnreadable();

  const now = new Date();
  const [lpaUnit] = useLpaUnit(unitSystem);
  // Keep an invalid birth date editable without giving screening questions an age.
  const readScreen = (at: Date) => {
    const shown = { ...inputs, unitSystem };
    if (shown.birthYear !== undefined && !birthKept({ birthYear: shown.birthYear }, at)) shown.birthYear = undefined;
    return recordScreen(at, { ...metricUnitOverrides, lpaUnit }, { inputs: shown, medications, screenings });
  };
  const screen = readScreen(now);
  const ready = screen && 'sections' in screen.plan ? screen.plan : undefined;
  const tiles = ready?.tiles ?? [];
  const validation = validateHealthInputs(planInputs, now);
  const kept = planInputsFrom(planInputs, validation);
  const planBasis = kept ? { age: planMeasures(kept, now).age, screeningAge: screeningAge(kept, now) } : null;
  const validationErrors = planInputs.heightCm && validation.errors
    ? convertValidationErrorsToUnits(getValidationErrors(validation.errors), unitSystem) : null;
  const series = useMemo(() => loadDerivedSeries({ heightCm: inputs.heightCm }), [history, inputs.heightCm]);
  const sex = isSex(inputs.sex) ? inputs.sex : undefined;
  const errors = validationErrors ?? NO_ERRORS;

  const knownMinor = knownMinorOf(effectiveInputs, now);

  const isMobile = useIsMobile();
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;
  const isWideDesktop = useIsWideDesktop(1200);
  const floatingChat = !isMobile && !isWideDesktop && reached === 4;
  const prefetchedData = useChatPrefetch(floatingChat, epoch, floatingChatOpen);
  const { activeTab, selectTab, tabIds, chatCardRef, tabBarRef } = useTabs(rootRef, isMobile);

  const sectionsRef = useOpenEvents({ isMobile, hasSuggestions: !!ready?.sections.length, fullForm, activeTab });

  const [revealCell, setRevealCell] = useRevealCell(isMobileRef, tabIds);

  const forgetRecord = useForgetRecord({ setInputs, clearForErase, cancelPendingSave, profileTimer, markSaved, dropListSaves, units });

  // Every fromChat weight caller must call chatWeight to report the onboarding answer.
  const handleInputChange = useCallback(<K extends keyof HealthInputs>(field: K, value: HealthInputs[K] | undefined, unit?: UnitSystem, fromChat = false) => {
    if (ONBOARDING_FIELDS.includes(field) && (fromChat ? field !== 'weightKg' : !LANDING_FIELDS.includes(field))) answered(null);
    if (unit) typedIn.current[field] = { value, unit };
    if (field === 'sex' || field === 'heightCm') dropProfileProposal();
    if (field === 'birthYear' || field === 'birthMonth') clearBirthRefused();
    setInputs(prev => ({ ...prev, [field]: value }));
  }, []);
  // Log the event name only, never the answer (health information).
  const handleAlcoholAnswer = useCallback((answer: AlcoholAnswer) => {
    trackProductEvent('alcohol_question_answered');
    handleInputChange('alcohol', answer);
  }, [handleInputChange]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const showForm = useCallback(() => {
    if (isMobileRef.current) selectTab('health');
    setSettingsOpen(false);
  }, [selectTab]);
  const { chatEditTarget, clearChatEdits, dropProfileProposal, banners: chatEditBanners } = useChatEdits({
    medications, inputs, inputsRef, unitSystem, eraseUnshown, erasing: isDeleting, handleInputChange, handleMedicationChange,
    medicationWaiting, vitalsPrefillRef, bloodTestPrefillRef, showForm, reveal: setRevealCell, fullForm, chatWeight: () => chatWeight(weightStepOpen(previousMeasurements) && (inputsRef.current.weightKg === undefined || inputRangeFault('weightKg', inputsRef.current.weightKg) !== null)),
  });

  const emailCaptureActive = SHOPIFY_SURFACE; // Email capture and reminders require the Shopify server.

  const answeredIn = useCallback((field: 'weightKg' | 'birthYear' | null) => answered(field === 'weightKg' && !emailCaptureActive ? null : field), [answered, emailCaptureActive]);
  const landOnMyHealth = useCallback(() => {
    selectTab('health');
    requestAnimationFrame(() => {
      if (readyTitleRef.current) readyTitleRef.current.focus({ preventScroll: true });
      else revealAndFocus(titleRef.current, 'start', false);
    });
  }, [selectTab]);

  const record = readableRecordSync();
  const guest = useContext(GuestContext);
  const plan = usePlanView({
    connected: guest === false || getBackendKind() === 'cloud',
    knownEmail: !!record && (record.profile.reportEmailCaptured || shownOptIn(record)?.status === 'active'),
    readReport: at => ({ screen: readScreen(at), file: readableRecordSync() }),
    layout: ready?.topics, planned: !!ready, knownMinor, shownErase,
    hasUnsavedLongitudinal: loaded && LONGITUDINAL_FIELDS.some(f => inputs[f] !== undefined),
    onSaveLongitudinal: handleSaveLongitudinal,
    showEmailCapture: emailCaptureActive,
    formStage: reached,
    alcoholQuestion: { answer: inputs.alcohol, onAnswer: handleAlcoholAnswer, aboutYouRow: aboutYouLow },
  });

  const { accountHost, setAccountHost, settingsShown, closeSettings, personButton } = useSettingsPlace({ settingsOpen, setSettingsOpen, isMobile, activeTab, selectTab, titleRef, isMobileRef });
  // Mount only one picker at a time. Switching tabs can close it mid-pick.
  const storageCard = syncControl?.({ hasData: plan.planned || (isMobile && settingsShown), attention: plan.attention });

  const myHealthProps = {
    plan, tiles, series, screen, sectionsRef, setShowUploadModal: openUpload, titleRef, readyTitleRef,
    storageBar,
    personButton,
    saveAlert,
    syncAlert, inboxUnits: loaded ? unitSystem : undefined,
    settingsOpen: settingsShown,
    chatOpen: isMobile && activeTab === 'chat',
    onSettingsClose: closeSettings,
    settingsHost: isMobile ? accountHost : undefined,
    // Known minors are never enrolled in reminders and must not see the mailing-list box.
    reminders: plan.planned && !knownMinor ? remindersSection : null,
    storageCard,
    // Keep Delete available even if the first read failed.
    recordHeld: readFailed || unreadable > 0 || Object.keys(inputs).length > 0 || [previousMeasurements, medications, screenings, supplements, documentHistory, labValueHistory].some(list => list.length > 0), isDeleting,
    onDelete: async () => { const outcome = await eraseAll(); if (outcome === 'saved' || (outcome === 'retained' && isMobileRef.current)) closeSettings(); },
    storageAtFoot: getBackendKind() === 'local',
    onPlanReadyDismiss: planReady ? dismissPlanReady : undefined,
    healthDocuments: documentHistory, onDocumentDeleted: dropDocument,
  };
  const myHealth = (form: FormSlots) => (
    <OpenEvidenceContext.Provider value={plan.evidence}><MyHealth form={form} {...myHealthProps}/></OpenEvidenceContext.Provider>
  );

  const inputPanelProps = {
    shownErase, medicationHistory: record?.medicationHistory,
    inputs,
    onChange: handleInputChange,
    errors: birthRefused ? { ...errors, birthMonth: birthRefused } : errors,
    unitSystem, lpaUnit,
    onUnitSwitch: onSwitch,
    unitOverrides, startUnitOf,
    onToggleFieldUnit: handleToggleFieldUnit,
    previousMeasurements,
    bloodTestHistory,
    vitalsHistory,
    labValues: labValueHistory,
    onLabValueAdded: refreshLabValues,
    offersPsa: screen?.myData.planRows.offersPsa,
    onSaveBloodTestBatch: handleSaveLongitudinal,
    onCorrectValue: handleCorrectValue,
    moveTest,
    onMedicationChange: handleMedicineSave,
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
    revealCell,
  };

  const chatSectionProps = useChatSectionProps({ planInputs, unitSystem, shownUnits: { unitOverrides, lpaUnit }, medications, screenings, bloodTestHistory, vitalsHistory, prefetchedData, chatEditTarget });

  if (recordHidden) return <RecordHidden rootRef={rootRef} storage={<>{storageBar}{storageCard}</>} onDelete={myHealthProps.onDelete} isDeleting={isDeleting}/>;

  // Keep mobile tab panels mounted with hidden so drafts, chat history and form inputs survive tab switches.
  const panel = (tab: TabId, children: ReactNode) => (
    <div className="hr-tabpanel" role="tabpanel" id={panelDomId(tabIds, tab)} aria-labelledby={tabDomId(tabIds, tab)} hidden={activeTab !== tab}>
      {children}
    </div>
  );
  const healthForm = <fieldset className="health-form-lock" disabled={isDeleting}><RemovalProvider erase={shownErase} reread={ownSave}>
    <InputPanel {...inputPanelProps}>{myHealth}</InputPanel>
  </RemovalProvider></fieldset>;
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
          {panel('chat', <>{saveAlert}{chat}</>)}
          {panel('account', <fieldset className="health-form-lock mh-account" disabled={isDeleting} ref={setAccountHost}/>)}
          <BottomTabBar activeTab={activeTab} onTabChange={selectTab} idPrefix={tabIds} barRef={tabBarRef} />
        </>
      ) : (
        <div className="health-tool-content">
          <div className="health-tool-main">{healthForm}</div>
          {isWideDesktop && chat}
        </div>
      )}

      {/* key={shownErase} remounts the modal on erase so a prior review cannot save pre-erase values into the new record. */}
      {(uploadLoad.kind === 'loading' || uploadLoad.kind === 'failed') && uploadLoad.shell && <UploadShell mode={uploadLoad.kind} opener={uploadLoad.shell.opener} onClose={closeUploadShell}/>}
      {uploadLoad.kind === 'ready' && <uploadLoad.code.UploadModal
        key={shownErase}
        open={!!showUploadModal} opener={showUploadModal ? showUploadModal.opener : null}
        onOpen={() => setShowUploadModal({ opener: null })}
        unitSystem={unitSystem}
        metricUnitOverrides={metricUnitOverrides}
        onSetFieldUnit={setFieldUnit}
        onComplete={() => { const read = rereadRecord('upload'); answered(null); return read; }}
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
