import { useCallback, useEffect, useMemo, useRef, useReducer, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import type { HealthInputs } from '@roadmap/health-core/types';
import type { ApiMedication } from '@roadmap/health-core/mappings';
import { FIELD_TO_METRIC } from '@roadmap/health-core/mappings';
import { toCanonicalValue, type MetricType, type UnitSystem } from '@roadmap/health-core/units';
import { VITALS_INPUT_FIELDS, type ProposedEdit, type ProposedFieldEdit, type ProposedMedicationEdit, type ProposedProfileEdit } from '@roadmap/health-core/chat-edits';
import { chatMedicationChange, chatProfileRows, chatUndoDecision, chatUndoWritten, statedProfile, unsavedProfile, type ChatMedicationRow } from '@roadmap/health-core/chat-edits-apply';
import { ERASE_IN_PROGRESS, RECORD_CHANGED_SINCE_ASKED } from '@roadmap/health-core/erase';
import { askedUnder, getEraseIdentity, loadLatestMeasurementsSync, holdsUnreadableMedication, stillShown } from '../lib/roadmap-data';
import type { ChatEditTarget } from '../hooks/useChatState';
import { chatRefusalLines, type ChatEditRefusal } from '@roadmap/health-core/chat-edit-refusals';
import { trackProductEvent } from '../lib/server-api';
import type { BloodTestPrefillFn } from './BloodTestTimeline';
import type { VitalsPrefillFn } from './StartingInfoVitals';

// Only a shown reply may apply edits. An erase refusal replaces any earlier Undo or Save.
// A reply for a thread no longer shown must say and apply nothing.
function replyStanding(asked: string, stayed: boolean): 'shown' | 'erasing' | 'recordChanged' | 'threadLeft' {
  if (!stayed) return 'threadLeft';
  if (stillShown(asked)) return 'shown';
  return asked === getEraseIdentity() && asked === askedUnder() ? 'erasing' : 'recordChanged';
}

export function routeVitalsEdit(matrixMounted: boolean): 'matrix' | 'field' {
  return matrixMounted ? 'matrix' : 'field';
}

const profileFields = (p: ProposedProfileEdit) =>
  [...(p.sex ? ['sex' as const] : []), ...(p.heightCm !== null ? ['heightCm' as const] : [])];

interface ChatEditsDeps {
  medications: ApiMedication[];
  inputs: Partial<HealthInputs>;
  inputsRef: MutableRefObject<Partial<HealthInputs>>;
  unitSystem: UnitSystem;
  /** True when the store holds an erase not yet shown on screen. */
  eraseUnshown: () => boolean;
  erasing: boolean;
  handleInputChange: <K extends keyof HealthInputs>(field: K, value: HealthInputs[K] | undefined, unit?: UnitSystem, fromChat?: boolean) => void;
  handleMedicationChange: (medicationKey: string, drugName: string, doseValue: number | null, doseUnit: string | null) => void;
  /** A medication's save still waits on its timer. */
  medicationWaiting: (key: string) => boolean;
  vitalsPrefillRef: MutableRefObject<VitalsPrefillFn | null>;
  bloodTestPrefillRef: MutableRefObject<BloodTestPrefillFn | null>;
  showForm: () => void;
  reveal: (cell: { field: string; grid: boolean }) => void;
  chatWeight: () => void;
  fullForm: boolean;
}

// Undo restores all saved rows changed by the reply, including resets, last edit first.
// Only explicit edits guard Undo. One unreadable prior row rules out the whole Undo.
type Undo = { before: ChatMedicationRow[]; written: ChatMedicationRow[] } | 'unavailable';
type Lines = ReturnType<typeof chatRefusalLines>;
type Edits = Lines & { kind: 'edits'; medUndo: Undo | null; profileProposal: ProposedProfileEdit | null };
/** `at` is the erase identity at refusal, so the notice survives that erase and no later one. */
type Refusal = { kind: 'recordChanged' | 'erasing'; at: string };
type Banners = Edits | Refusal;
type BannerEvent =
  // An undefined profile keeps the earlier proposal. Null clears it.
  | { type: 'reply'; lines: Lines; undo: Undo | null; profile: ProposedProfileEdit | null | undefined }
  | { type: 'refused'; notice: Refusal }
  | { type: 'eraseShown'; at: string }
  | { type: 'clearNotice' }
  | { type: 'undoRefused' }
  | { type: 'dismiss'; part: keyof Lines | 'medUndo' | 'profileProposal' };

const empty: Edits = { kind: 'edits', medUndo: null, profileProposal: null, medications: null, review: null };

export function transition(state: Banners, event: BannerEvent): Banners {
  switch (event.type) {
    case 'refused': return event.notice;
    case 'eraseShown': return state.kind !== 'edits' && state.at === event.at ? state : empty;
    case 'clearNotice': return state.kind === 'edits' ? { ...state, medications: null, review: null } : empty;
    case 'dismiss': return state.kind === 'edits' ? { ...state, [event.part]: null } : state;
    case 'undoRefused': return state.kind === 'edits' ? { ...state, medUndo: null, medications: RECORD_CHANGED_SINCE_ASKED } : state;
    case 'reply': {
      const prior = state.kind === 'edits' ? state : empty;
      return {
        kind: 'edits', ...event.lines,
        medUndo: event.undo ?? (event.lines.medications ? null : prior.medUndo),
        profileProposal: event.profile === undefined ? prior.profileProposal : event.profile,
      };
    }
  }
}

export function useChatEdits({
  medications, inputs, inputsRef, unitSystem, eraseUnshown, erasing, handleInputChange, handleMedicationChange,
  medicationWaiting, vitalsPrefillRef, bloodTestPrefillRef, showForm, reveal, chatWeight, fullForm,
}: ChatEditsDeps) {
  const [state, dispatch] = useReducer(transition, empty);
  const { medUndo, profileProposal, medications: medicationLine, review } = state.kind === 'edits' ? state : empty;
  const notice = state.kind === 'edits' ? null : state;
  if (notice?.kind === 'erasing' && !erasing) dispatch({ type: 'clearNotice' });
  const medicationsRef = useRef(medications);
  medicationsRef.current = medications;

  const chatWeightRef = useRef(chatWeight);
  chatWeightRef.current = chatWeight;
  // Keep pending blood tests out of inputs so they cannot drive the plan before saving.
  // Only this page holds the latest proposal per test. Erase or reload drops it.
  const waitingBloodTests = useRef(new Map<MetricType, ProposedFieldEdit>());
  const applyFieldEdit = useCallback((edit: ProposedFieldEdit): boolean => {
    const metric = FIELD_TO_METRIC[edit.field] as MetricType | undefined;
    if (!metric) return false;
    if (VITALS_INPUT_FIELDS.includes(edit.field)) {
      if (edit.field === 'weightKg') chatWeightRef.current();
      const filled = routeVitalsEdit(!!vitalsPrefillRef.current) === 'matrix'
        && vitalsPrefillRef.current!(metric, edit.displayValue, edit.unitSystem, edit.date) !== null;
      if (!filled) handleInputChange(edit.field, toCanonicalValue(metric, edit.displayValue, edit.unitSystem), edit.unitSystem, true);
      return filled;
    }
    if (!bloodTestPrefillRef.current) { waitingBloodTests.current.set(metric, edit); return false; }
    return bloodTestPrefillRef.current(metric, edit.displayValue, edit.unitSystem, edit.date) !== null;
  }, [handleInputChange, vitalsPrefillRef, bloodTestPrefillRef]);

  // The grids must register their prefills before this effect runs.
  // Clear waist and pressure from inputs so no later save commits them unconfirmed under today.
  useEffect(() => {
    const prefill = vitalsPrefillRef.current;
    if (!fullForm || !prefill) return;
    const waiting = VITALS_INPUT_FIELDS.filter(field => field !== 'weightKg' && inputsRef.current[field] !== undefined);
    for (const field of waiting) {
      prefill(FIELD_TO_METRIC[field] as MetricType, inputsRef.current[field] as number, 'si', null); // canonical: cm, mmHg
      handleInputChange(field, undefined);
    }
    const bloodTest = bloodTestPrefillRef.current;
    if (!bloodTest) return;
    for (const [metric, edit] of waitingBloodTests.current) bloodTest(metric, edit.displayValue, edit.unitSystem, edit.date);
    waitingBloodTests.current.clear();
  }, [fullForm, inputsRef, vitalsPrefillRef, bloodTestPrefillRef, handleInputChange]);

  // `stated` includes every medication key in the reply, even those edited later.
  const applyMedicationEdit = useCallback((edit: ProposedMedicationEdit, stated: ReadonlySet<string>) => {
    const saved = loadLatestMeasurementsSync()?.medications ?? [];
    const onForm = medicationsRef.current.find(m => m.medicationKey === edit.medicationKey);
    const { undo, reset } = chatMedicationChange(edit, saved, stated, onForm);
    const resets = !!reset && (undo.some(m => m.medicationKey === reset) || medicationWaiting(reset) || holdsUnreadableMedication(reset, true));
    const undoable = ![edit.medicationKey, resets && reset].some(key => key && holdsUnreadableMedication(key));
    // Reset escalation first unless this reply states it. Pending answers also belong to the old drug.
    if (resets) handleMedicationChange(reset, 'not_yet', null, null);
    handleMedicationChange(edit.medicationKey, edit.drugName, edit.doseValue, edit.doseUnit);
    return undoable ? undo : null;
  }, [handleMedicationChange, medicationWaiting]);

  const pendingProfile = profileProposal && unsavedProfile(profileProposal, inputs, unitSystem);
  // Profile fields save on change. Keep proposals out of the form until the user presses Save.
  const answerProfileProposal = (save: boolean) => {
    if (!pendingProfile) return;
    if (eraseUnshown()) { dispatch({ type: 'dismiss', part: 'profileProposal' }); return; }
    if (save && pendingProfile.sex) handleInputChange('sex', pendingProfile.sex);
    if (save && pendingProfile.heightCm !== null) handleInputChange('heightCm', pendingProfile.heightCm);
    for (const field of profileFields(pendingProfile)) trackProductEvent('chat_profile_edit', { field, choice: save ? 'saved' : 'declined' });
    dispatch({ type: 'dismiss', part: 'profileProposal' });
  };

  const handleProposeEdit = useCallback((edits: ProposedEdit[], asked: string, stayed: boolean, refusals: ChatEditRefusal[] = []) => {
    const standing = replyStanding(asked, stayed);
    if (standing === 'threadLeft') return;
    if (standing === 'recordChanged' || standing === 'erasing') {
      dispatch({ type: 'refused', notice: { kind: standing, at: getEraseIdentity() } });
      return;
    }
    let editedField: string | null = null;
    let inGrid = false;
    const stated = new Set(edits.flatMap(e => (e.kind === 'medication' ? [e.medicationKey] : [])));
    const undo: ChatMedicationRow[] = [];
    const medicationEdits: ProposedMedicationEdit[] = [];
    let undoable = true;
    for (const edit of edits) {
      switch (edit.kind) {
        case 'field': if (applyFieldEdit(edit)) inGrid = true; editedField ??= edit.field; break;
        case 'medication': {
          medicationEdits.push(edit);
          const rows = applyMedicationEdit(edit, stated);
          if (rows) undo.unshift(...rows); else undoable = false;
          break;
        }
        case 'profile': break;
        default: break;
      }
    }
    const profile = statedProfile(edits);
    const pending = profile ? unsavedProfile(profile, inputsRef.current, unitSystem) : undefined;
    dispatch({ type: 'reply', lines: chatRefusalLines(refusals), profile: pending,
      undo: !undoable ? 'unavailable' : undo.length ? { before: undo, written: chatUndoWritten(medicationEdits) } : null });
    if (pending) for (const field of profileFields(pending)) trackProductEvent('chat_profile_edit', { field, choice: 'shown' });
    if (editedField) {
      showForm();
      reveal({ field: editedField, grid: inGrid });
    }
  }, [applyFieldEdit, applyMedicationEdit, unitSystem, inputsRef, showForm, reveal]);
  const chatEditTarget: ChatEditTarget = useMemo(() => ({
    ask: () => { dispatch({ type: 'clearNotice' }); return askedUnder(); },
    take: handleProposeEdit,
    leave: () => dispatch({ type: 'clearNotice' }),
  }), [handleProposeEdit]);

  const undoMedEdit = useCallback(() => {
    if (!medUndo || medUndo === 'unavailable') return;
    if (eraseUnshown()) return dispatch({ type: 'dismiss', part: 'medUndo' });
    // The form can hold unsaved edits and the store can hold remote changes the form has yet to show.
    const saved = medUndo.written.filter(m => !medicationWaiting(m.medicationKey));
    if (chatUndoDecision(medUndo.written, medicationsRef.current) === 'refuse' ||
        chatUndoDecision(saved, loadLatestMeasurementsSync()?.medications ?? []) === 'refuse') {
      return dispatch({ type: 'undoRefused' });
    }
    for (const m of medUndo.before) handleMedicationChange(m.medicationKey, m.drugName, m.doseValue, m.doseUnit);
    dispatch({ type: 'dismiss', part: 'medUndo' });
  }, [medUndo, handleMedicationChange, medicationWaiting, eraseUnshown]);

  const clearChatEdits = useCallback(() => {
    waitingBloodTests.current.clear();
    dispatch({ type: 'eraseShown', at: getEraseIdentity() });
  }, []);
  const dropProfileProposal = useCallback(() => dispatch({ type: 'dismiss', part: 'profileProposal' }), []);

  const unreadable = (part: 'medications' | 'review') => {
    const words = part === 'medications' ? medicationLine : review;
    if (!words) return null;
    const dismiss = () => dispatch({ type: 'dismiss', part });
    return (
      <div className="chat-med-undo chat-edit-refusal" data-part={part} role="status">
        <span className="chat-med-undo-text">{words}</span>
        <button type="button" className="chat-med-undo-dismiss" aria-label="Dismiss" onClick={dismiss}>✕</button>
      </div>
    );
  };

  // Portals sit outside the masked widget root, so keep data-clarity-mask="true" here.
  const banners = (medUndo || pendingProfile || notice || medicationLine || review) && createPortal(
    <div className="chat-banners no-print" data-clarity-mask="true">
      {notice && (
        <div className="chat-med-undo" role="status">
          <span className="chat-med-undo-text">{notice.kind === 'erasing' ? ERASE_IN_PROGRESS : RECORD_CHANGED_SINCE_ASKED}</span>
          <button type="button" className="chat-med-undo-dismiss" aria-label="Dismiss" onClick={() => dispatch({ type: 'clearNotice' })}>✕</button>
        </div>
      )}
      {unreadable('medications')}
      {medUndo && (
        <div className="chat-med-undo" role="status">
          <span className="chat-med-undo-text">
            Medication updated from chat.
            {medUndo === 'unavailable' && " Undo isn't available: an earlier entry couldn't be read."}
          </span>
          {medUndo !== 'unavailable' && <button type="button" className="chat-med-undo-btn" onClick={undoMedEdit}>Undo</button>}
          <button
            type="button"
            className="chat-med-undo-dismiss"
            aria-label="Dismiss"
            onClick={() => dispatch({ type: 'dismiss', part: 'medUndo' })}
          >✕</button>
        </div>
      )}
      {unreadable('review')}
      {pendingProfile && (
        <div className="chat-med-undo chat-profile-proposal" role="status">
          <span className="chat-med-undo-text">
            Save to your profile: {chatProfileRows(pendingProfile, inputs, unitSystem).map(({ field, value, replaces }) =>
              replaces ? `${field === 'heightCm' ? 'height ' : ''}${value} (replaces ${replaces})` : value
            ).join(', ')}?
          </span>
          <button type="button" className="chat-med-undo-btn" onClick={() => answerProfileProposal(true)}>Save</button>
          <button type="button" className="chat-med-undo-dismiss" onClick={() => answerProfileProposal(false)}>Not now</button>
        </div>
      )}
    </div>,
    document.body,
  );

  return { chatEditTarget, clearChatEdits, dropProfileProposal, banners };
}
