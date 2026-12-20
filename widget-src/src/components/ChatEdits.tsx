// Edits the chat proposes, routed to the real form (US-16 AC1, AC2; US-67):
// a field fills its matrix cell or form field as a draft, a medication
// change saves at once with a one-shot Undo, and a sex or height waits in a
// banner for Save. HealthTool owns the form; this owns what the chat asked.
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

/** Where a reply stands against the screen as it lands, in one test of the
 *  turn's whole identity (US-16 AC2a, US-67 AC2): its thread (`stayed`) and the
 *  erase it was asked under. Only a 'shown' reply applies its edits, sets Undo
 *  or shows a refusal; an 'erasing' one (both halves held, the record refusing
 *  while this tab's erase reads, lead A6) or a 'recordChanged' one says only
 *  that; a 'threadLeft' one says and applies nothing in the thread now shown. */
function replyStanding(asked: string, stayed: boolean): 'shown' | 'erasing' | 'recordChanged' | 'threadLeft' {
  if (!stayed) return 'threadLeft';
  if (stillShown(asked)) return 'shown';
  return asked === getEraseIdentity() && asked === askedUnder() ? 'erasing' : 'recordChanged';
}

/** Decide where a chatbot vitals edit should land. When the vitals matrix is
 *  mounted (`matrixMounted`, i.e. its prefill ref is registered: the whole
 *  form) the value routes to the matrix cell so it pre-fills AND flashes;
 *  otherwise it goes to the form's inputs: a weight to the box beside the
 *  height, a waist or pressure to wait, unshown, for the hand-over below.
 *  Pure, so the routing is unit-testable without rendering. */
export function routeVitalsEdit(matrixMounted: boolean): 'matrix' | 'field' {
  return matrixMounted ? 'matrix' : 'field';
}

/** The profile fields a chat proposal carries: the names its counter may send (US-16 AC2). */
const profileFields = (p: ProposedProfileEdit) =>
  [...(p.sex ? ['sex' as const] : []), ...(p.heightCm !== null ? ['heightCm' as const] : [])];

interface ChatEditsDeps {
  medications: ApiMedication[];
  inputs: Partial<HealthInputs>;
  inputsRef: MutableRefObject<Partial<HealthInputs>>;
  unitSystem: UnitSystem;
  /** The store holds an erase the screen does not show (US-16 AC2a). */
  eraseUnshown: () => boolean;
  /** This tab's erase is under way (the erase machine's phase). */
  erasing: boolean;
  handleInputChange: <K extends keyof HealthInputs>(field: K, value: HealthInputs[K] | undefined, unit?: UnitSystem, fromChat?: boolean) => void;
  handleMedicationChange: (medicationKey: string, drugName: string, doseValue: number | null, doseUnit: string | null) => void;
  /** A medication's save still waits on its timer. */
  medicationWaiting: (key: string) => boolean;
  vitalsPrefillRef: MutableRefObject<VitalsPrefillFn | null>;
  bloodTestPrefillRef: MutableRefObject<BloodTestPrefillFn | null>;
  /** The hand-off: the form comes into view (a phone's tab, Settings closed)... */
  showForm: () => void;
  /** ...and shows the field the chat filled. */
  reveal: (cell: { field: string; grid: boolean }) => void;
  /** The chat's weight, to the box or the grid: the onboarding's answer while the record's weight step is open and the box holds no plausible typed weight, or while the landing waits on a typed weight (US-62 AC31a, H53). */
  chatWeight: () => void;
  /** The whole form, with the vitals grid, is open (US-62 AC13). */
  fullForm: boolean;
}

// What the chat's banners show, as one state (US-16 AC2e, AC6, US-67 AC2).
// Undo: a one-shot undo for a medication change the chat just applied (medications
// auto-save, so the chat states the change; only this banner offers Undo). It holds every
// earlier row (`before`), including any answer it reset. Only the reply's explicit edits
// (`written`) guard Undo. If any changed, Undo writes nothing and the
// medications line says the record changed (US-67 AC8). 'unavailable': the change replaced a row
// this build cannot read, so the banner offers no Undo (US-67 N3).
// profileProposal: a sex or height the chat proposed, waiting for the user's Save (US-16
// AC2). The form writes these on change, so nothing reaches the form until then.
// medications, review: a part of the reply that could not be read, one sentence per part,
// the iPhone's words, each beside its own part's banner. They go at the next send or
// conversation switch, as the iPhone's do.
// Refusal: a reply's edits refused because the record moved since the question (`at` is the
// erase it was refused at, so the line outlasts that erase and no later one), or because the
// reply landed while this tab's erase read ('erasing'; it goes when that erase stops short,
// A6 R2). A refusal replaces the whole state: no earlier Undo or Save stays beside it.
type Undo = { before: ChatMedicationRow[]; written: ChatMedicationRow[] } | 'unavailable';
type Lines = ReturnType<typeof chatRefusalLines>;
type Edits = Lines & { kind: 'edits'; medUndo: Undo | null; profileProposal: ProposedProfileEdit | null };
type Refusal = { kind: 'recordChanged' | 'erasing'; at: string };
type Banners = Edits | Refusal;
type BannerEvent =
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
        // No proposal keeps the earlier one. An already saved proposal clears it.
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
  // If the erase stops short, nothing is being deleted anymore.
  if (notice?.kind === 'erasing' && !erasing) dispatch({ type: 'clearNotice' });
  // The form's medications, unsaved changes included: a chat change is
  // judged against these as well as the saved ones (US-06 AC12).
  const medicationsRef = useRef(medications);
  medicationsRef.current = medications;

  const chatWeightRef = useRef(chatWeight); // the page's newest, without a new edit handler each render
  chatWeightRef.current = chatWeight;
  // A chat blood test sent before the whole form, as stated, for the blood-test grid's hand-over (US-16 AC1).
  // It has no place in `inputs`, whose values the plan reads. Only this page holds it: an erase or a reload drops it.
  const waitingBloodTests = useRef(new Map<MetricType, ProposedFieldEdit>());
  /** Returns whether the edit filled a grid cell (the table then opens, US-62 AC11). */
  const applyFieldEdit = useCallback((edit: ProposedFieldEdit): boolean => {
    const metric = FIELD_TO_METRIC[edit.field] as MetricType | undefined;
    if (!metric) return false;
    // Vitals (weight/waist/BP). When the vitals MATRIX is mounted (the whole
    // form), route into its draft/backfill cell so it pre-fills AND flashes —
    // exactly like the blood-test matrix. The matrix only registers its prefill
    // ref while mounted, so a non-null ref is the "matrix is shown" signal.
    // Before the whole form (ref null) the edit sets the form's inputs: the
    // weight box shows a weight; a waist or pressure waits for the hand-over.
    if (VITALS_INPUT_FIELDS.includes(edit.field)) {
      if (edit.field === 'weightKg') chatWeightRef.current();
      // The matrix refuses a weight it does not show (the weight beside the
      // height, US-62 AC13): that edit goes to the visible field.
      const filled = routeVitalsEdit(!!vitalsPrefillRef.current) === 'matrix'
        && vitalsPrefillRef.current!(metric, edit.displayValue, edit.unitSystem, edit.date) !== null;
      if (!filled) handleInputChange(edit.field, toCanonicalValue(metric, edit.displayValue, edit.unitSystem), edit.unitSystem, true);
      return filled;
    }
    // Blood-test metrics → the timeline matrix's draft/backfill cell. Before the whole form there is no
    // matrix: the edit waits, one per test (the later wins), for the hand-over below.
    if (!bloodTestPrefillRef.current) { waitingBloodTests.current.set(metric, edit); return false; }
    return bloodTestPrefillRef.current(metric, edit.displayValue, edit.unitSystem, edit.date) !== null;
  }, [handleInputChange, vitalsPrefillRef, bloodTestPrefillRef]);

  // The hand-over (US-16 AC1, R1): a chat waist or pressure sent before the whole form waited in `inputs`,
  // a blood test in `waitingBloodTests`, which goes to the blood-test grid the same way.
  // This effect is the moment: the commit in which `fullForm` turns true (the grid mounts in it, and its
  // effect registers the prefill before this one runs), or the mount of a page whose form is already open.
  // Each waiting value moves into the grid's draft, flashed and unsaved, and leaves `inputs`. So once the
  // form is open no waist or pressure lives in `inputs`, and no field save, PSA commit, PDF or upload can
  // save one under today. It moves no focus (D3): the landing keeps it, and the flash and the "Unsaved
  // values: review" cue show the value.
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

  /** Apply one chat medication edit; returns the rows it wrote, as they were
   *  before, for Undo, or null when it replaces a row this build cannot read
   *  (US-65): Undo could not put that row back (US-67 N3). `stated` holds
   *  every key the same reply names. */
  const applyMedicationEdit = useCallback((edit: ProposedMedicationEdit, stated: ReadonlySet<string>) => {
    // Snapshot the prior values FIRST so Undo can restore them: the saved
    // ones, from the copy the banner's erase check reads (US-16 AC2a).
    // The rule is health-core's, shared with the iPhone (US-06 AC12, US-67 AC4):
    // a new drug or dose resets the drug's escalation answer, escalation first,
    // unless the same reply states it. Flat mode too: the chat changes the drug
    // on purpose. An answer the form holds but has not saved yet, or one this
    // build cannot read, was about the old drug too: it is reset as well, as on
    // the iPhone, and only the readable saved one is Undo's to restore.
    const saved = loadLatestMeasurementsSync()?.medications ?? [];
    const onForm = medicationsRef.current.find(m => m.medicationKey === edit.medicationKey);
    const { undo, reset } = chatMedicationChange(edit, saved, stated, onForm);
    const resets = !!reset && (undo.some(m => m.medicationKey === reset) || medicationWaiting(reset) || holdsUnreadableMedication(reset, true));
    const undoable = ![edit.medicationKey, resets && reset].some(key => key && holdsUnreadableMedication(key));
    if (resets) handleMedicationChange(reset, 'not_yet', null, null);
    handleMedicationChange(edit.medicationKey, edit.drugName, edit.doseValue, edit.doseUnit);
    return undoable ? undo : null;
  }, [handleMedicationChange, medicationWaiting]);

  // Only what the profile does not already hold shows, however it changed since.
  const pendingProfile = profileProposal && unsavedProfile(profileProposal, inputs, unitSystem);
  const answerProfileProposal = (save: boolean) => {
    if (!pendingProfile) return;
    // The store holds an erase the screen does not show: write nothing (US-16 AC2a).
    if (eraseUnshown()) { dispatch({ type: 'dismiss', part: 'profileProposal' }); return; }
    if (save && pendingProfile.sex) handleInputChange('sex', pendingProfile.sex);
    if (save && pendingProfile.heightCm !== null) handleInputChange('heightCm', pendingProfile.heightCm);
    for (const field of profileFields(pendingProfile)) trackProductEvent('chat_profile_edit', { field, choice: save ? 'saved' : 'declined' });
    dispatch({ type: 'dismiss', part: 'profileProposal' });
  };

  const handleProposeEdit = useCallback((edits: ProposedEdit[], asked: string, stayed: boolean, refusals: ChatEditRefusal[] = []) => {
    // The record moved since the question, the store holds an erase the
    // screen does not show, or this tab's erase runs: the reply comes from the
    // conversation the erase tombstones. None of it applies, and the chat says so, as the iPhone's
    // does (US-16 AC2a, US-67 AC5); its words may claim a change.
    // An earlier reply's Undo goes too: "Not saved" never shows beside it. A
    // reply for a thread no longer on screen says and applies nothing in the new one.
    const standing = replyStanding(asked, stayed);
    if (standing === 'threadLeft') return;
    if (standing === 'recordChanged' || standing === 'erasing') {
      dispatch({ type: 'refused', notice: { kind: standing, at: getEraseIdentity() } });
      return;
    }
    let editedField: string | null = null;
    let inGrid = false;
    const stated = new Set(edits.flatMap(e => (e.kind === 'medication' ? [e.medicationKey] : [])));
    // Undo restores every medication row the reply changed, the last edit
    // first; one Undo covers the whole reply, so a row it cannot restore
    // means none (US-67 N3). Field edits are drafts the person saves or discards.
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
        case 'profile': break; // merged below
        // A kind this build does not know writes nothing (an older server's reply, or a newer one's).
        default: break;
      }
    }
    // A reply's profile proposal replaces any pending one; within the reply, a
    // later stated field wins. A field already saved with the same value (as
    // the user sees it) needs no Save.
    const profile = statedProfile(edits);
    const pending = profile ? unsavedProfile(profile, inputsRef.current, unitSystem) : undefined;
    dispatch({ type: 'reply', lines: chatRefusalLines(refusals), profile: pending,
      undo: !undoable ? 'unavailable' : undo.length ? { before: undo, written: chatUndoWritten(medicationEdits) } : null });
    if (pending) for (const field of profileFields(pending)) trackProductEvent('chat_profile_edit', { field, choice: 'shown' });
    // Hand-off: the grid holding the pre-filled cell shows (US-62 AC11), and
    // on a phone the form's tab opens, so they SEE it and its Save button
    // (they were on the chat tab). Mirror landOnMyHealth.
    if (editedField) {
      showForm();
      reveal({ field: editedField, grid: inGrid });
    }
  }, [applyFieldEdit, applyMedicationEdit, unitSystem, inputsRef, showForm, reveal]);
  /** The chat's turn asks under the erase shown as it sends (US-16 AC2a). */
  const chatEditTarget: ChatEditTarget = useMemo(() => ({
    ask: () => { dispatch({ type: 'clearNotice' }); return askedUnder(); },
    take: handleProposeEdit,
    leave: () => dispatch({ type: 'clearNotice' }),
  }), [handleProposeEdit]);

  const undoMedEdit = useCallback(() => {
    if (!medUndo || medUndo === 'unavailable') return;
    // The store holds an erase the screen does not show: write nothing (US-16 AC2a).
    if (eraseUnshown()) return dispatch({ type: 'dismiss', part: 'medUndo' });
    // The form can hold an unsaved edit, the store a remote change the form hasn't shown (US-67 AC8).
    const saved = medUndo.written.filter(m => !medicationWaiting(m.medicationKey));
    if (chatUndoDecision(medUndo.written, medicationsRef.current) === 'refuse' ||
        chatUndoDecision(saved, loadLatestMeasurementsSync()?.medications ?? []) === 'refuse') {
      return dispatch({ type: 'undoRefused' });
    }
    for (const m of medUndo.before) handleMedicationChange(m.medicationKey, m.drugName, m.doseValue, m.doseUnit);
    dispatch({ type: 'dismiss', part: 'medUndo' });
  }, [medUndo, handleMedicationChange, medicationWaiting, eraseUnshown]);

  /** The screen moved to another erase: what the chat asked of the old record goes. */
  const clearChatEdits = useCallback(() => {
    waitingBloodTests.current.clear();
    dispatch({ type: 'eraseShown', at: getEraseIdentity() });
  }, []);
  /** The user's own sex or height outranks a chat proposal for it (US-16 AC2). */
  const dropProfileProposal = useCallback(() => dispatch({ type: 'dismiss', part: 'profileProposal' }), []);

  /** A part's refusal (US-67 AC2), in that part's place; dismissing it leaves the other part's. */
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

  // Undo banner for a medication the chat just changed (meds auto-save, so
  // the chat applies + states the change; this banner offers the Undo).
  // Both portal outside the masked widget root, so their column carries
  // the Clarity mask (US-09 AC8), and stacks them (styles.css .chat-banners).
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
      {/* US-16 AC2: a sex or height the chat proposed. Nothing is written
          until the user presses Save; Not now writes nothing. */}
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
