import React, { useId, useState, useRef, useReducer } from 'react';
import { flushSync } from 'react-dom';
import { getReportHtml, sendGuestReport, getReportEmailCaptured, markReportEmailCaptured, getShownErase } from '../lib/roadmap-data';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { trackProductEvent } from '../lib/server-api';
import { EMAIL_REGEX } from '../lib/email';
import { describedBy } from '../lib/aria';
import { getSkipEmailGate } from '../lib/assistant-config';
import { transition, PRINT_START, type PdfButton, type PrintState } from '../lib/plan-print-machine';

// 'skipped' and 'reminded' are reminders-only states. Only a successful sign-up persists.
type GuestEmailState = 'idle' | 'sending' | 'captured' | 'skipped' | 'reminded';

// The email field only subscribes to Klaviyo. No plan is emailed.
export const LOCAL_FIRST_EMAIL_HELPER = 'Get a PDF of your personalized plan, with detailed explanations and clinical references for every suggestion.';

export const GUEST_CAPTURE_BUTTON_LABEL = 'Get My Health Plan';

export const REMINDER_SIGNUP_LABEL = 'Email me when a check-up is due';
const REMINDER_SIGNUP_HELPER = "Optional. You don't need this to save your PDF.";
const REMINDER_SIGNUP_BUTTON = 'Remind me';
export const REMINDER_SIGNUP_DONE = "You're signed up. We'll email you when a check-up is due.";

// Never claim the plan is saved or suggest another browser.
// A device that refused storage runs from memory.
export const PDF_WINDOW_BLOCKED = "The PDF window didn't open. Try Save as PDF again. Some apps' built-in browsers block it.";

// Keep mounted and empty before each try so every refusal is announced.
function PdfNote({ show }: { show: boolean }) {
  return <span className="hr-pdf-blocked no-print" role="status">{show ? PDF_WINDOW_BLOCKED : ''}</span>;
}

function openPrintWindow(html: string): boolean {
  const printWindow = window.open('', '_blank');
  if (!printWindow) return false;
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.print();
  return true;
}

interface PlanPrint {
  print: PrintState;
  handlePrint: (at: PdfButton) => Promise<void>;
  // An erase forgets the window this record opened.
  forget: () => void;
}

export function usePlanPrint(hasPlan: boolean, hasUnsavedLongitudinal?: boolean, onSaveLongitudinal?: () => Promise<unknown>): PlanPrint {
  const [print, send] = useReducer(transition, PRINT_START);
  if (!hasPlan && transition(print, { type: 'planGone' }) !== print) send({ type: 'planGone' });

  // Claim before calling the tracker. An erase resets the record only.
  const claimed = useRef(new Set<string>());
  const trackOnce = (name: 'pdf_email_submitted' | 'pdf_window_opened') => {
    if (!SHOPIFY_SURFACE || claimed.current.has(name)) return;
    claimed.current.add(name);
    trackProductEvent(name);
  };

  const handlePrint = async (at: PdfButton) => {
    const press = { type: 'press', at } as const;
    if (transition(print, press) === print) return;
    if (at === 'capture') trackOnce('pdf_email_submitted');
    // Never wait for the save. The window must open inside the click or a popup blocker refuses it.
    if (at === 'bottom' && hasUnsavedLongitudinal && onSaveLongitudinal) onSaveLongitudinal().catch(() => {  });
    // Draw synchronously so getReportHtml copies the page before its first await.
    flushSync(() => send(press));
    let opened = false;
    try {
      const pending = getReportHtml();
      send({ type: 'copied' });
      const report = await pending;
      opened = report.success && !!report.html && openPrintWindow(report.html);
    } finally {
      // A restricted window can throw on document.write or print. End the try even then.
      send({ type: 'built', opened });
    }
    if (opened) trackOnce('pdf_window_opened');
    else trackProductEvent('pdf_window_blocked');
  };

  return { print, handlePrint, forget: () => send({ type: 'forget' }) };
}

type EmailBox = 'gate' | 'reminders' | null;

export function emailBox(state: GuestEmailState, gateSkipped: boolean): EmailBox {
  if (state === 'captured' || state === 'reminded') return null;
  return gateSkipped ? 'reminders' : 'gate';
}

// `emailCapture` must exclude minors and implies a plan.
export function pdfBox({ connected, knownEmail, planned, adult, emailCapture, state, gateSkipped, shopify }: {
  connected?: boolean; knownEmail?: boolean; planned: boolean; adult: boolean; emailCapture: boolean; state: GuestEmailState; gateSkipped: boolean; shopify: boolean;
}): { email: EmailBox; save: boolean } {
  if (shopify && (connected || knownEmail)) return { email: null, save: planned };
  return {
    email: emailCapture ? emailBox(state, gateSkipped) : null,
    save: planned && (!shopify || state === 'captured' || state === 'reminded' || gateSkipped || !adult),
  };
}

// Stage 4 is the form's last step. No plan card should glow while the gate pulses.
export function emailPulses(email: EmailBox, formStage: number | undefined): boolean {
  return email === 'gate' && formStage === 4;
}

// The storage pulse must never compete with the email gate.
export function storagePulse({ connected, knownEmail, shopify, state, gateSkipped, knownMinor, pdfOpened }: {
  connected?: boolean; knownEmail?: boolean; shopify: boolean; state: GuestEmailState; gateSkipped: boolean; knownMinor: boolean; pdfOpened: boolean;
}): boolean {
  return shopify && !connected && (knownEmail || state === 'captured' || state === 'reminded' || ((gateSkipped || knownMinor) && pdfOpened));
}

interface GuestEmailHook {
  email: string;
  setEmail: (v: string) => void;
  emailError: string;
  setEmailError: (v: string) => void;
  state: GuestEmailState;
  helperText: string;
  handleSubmit: () => void;
  // Read from the page, never stored.
  gateSkipped?: boolean;
}

interface EmailCaptureState {
  state: GuestEmailState; setState: (s: GuestEmailState) => void; gateSkipped: boolean;
  // Keep the draft when the box moves.
  draft: React.MutableRefObject<string>;
  // Each send needs its own token so an erase can release it and orphan that send.
  sending: React.MutableRefObject<object | null>;
  reset: () => void;
}

function startState(gateSkipped: boolean): GuestEmailState {
  return getReportEmailCaptured() ? 'captured' : gateSkipped ? 'skipped' : 'idle';
}

export function useEmailCaptureState(): EmailCaptureState {
  const [gateSkipped] = useState(getSkipEmailGate);
  const [state, setState] = useState<GuestEmailState>(() => startState(gateSkipped));
  const draft = useRef('');
  const sending = useRef<object | null>(null);
  const reset = () => { setState(startState(gateSkipped)); draft.current = ''; sending.current = null; };
  return { state, setState, gateSkipped, draft, sending, reset };
}

function useGuestEmailCapture(printReport: () => Promise<void>, { state, setState, gateSkipped, draft, sending }: EmailCaptureState): GuestEmailHook {
  const [email, setTyped] = useState(() => draft.current);
  const setEmail = (value: string) => { draft.current = value; setTyped(value); };
  const [emailError, setEmailError] = useState('');
  const helperText = LOCAL_FIRST_EMAIL_HELPER;
  // Enter can submit even while the button is disabled.

  // A send still pending at an erase belongs to the erased record.
  // Its answer must never reach the fresh box.
  const handleSubmit = async () => {
    if (sending.current) return;
    const claim = {};
    sending.current = claim;
    const mine = () => sending.current === claim;
    try {
      await submit({
        setState: (s) => { if (mine()) setState(s); },
        setEmailError: (e) => { if (mine()) setEmailError(e); },
      });
    } catch {
      if (mine()) { setEmailError('Failed to send. Please try again.'); setState(gateSkipped ? 'skipped' : 'idle'); }
    } finally {
      if (mine()) sending.current = null;
    }
  };

  const submit = async ({ setState, setEmailError }: { setState: (s: GuestEmailState) => void; setEmailError: (e: string) => void }) => {
    const trimmed = email.trim();
    if (!trimmed || !EMAIL_REGEX.test(trimmed)) {
      setEmailError('Please enter a valid email address');
      return;
    }
    setEmailError('');
    setState('sending');
    const erase = getShownErase(); // Use the record the capture was asked for.

    if (gateSkipped) {
      const result = await sendGuestReport(trimmed);
      if (result.success) {
        markReportEmailCaptured(erase);
        setState('reminded');
      } else {
        setEmailError(result.error || 'Failed to send. Please try again.');
        setState('skipped');
      }
      return;
    }

    // Opening after the network await would trip popup blockers.
    await printReport();

    const result = await sendGuestReport(trimmed);

    if (result.success) {
      markReportEmailCaptured(erase);
      setState('captured');
    } else {
      setEmailError(result.error || 'Failed to send. Please try again.');
      setState('idle');
    }
  };

  return { email, setEmail, emailError, setEmailError, state, helperText, handleSubmit, gateSkipped };
}

export function GuestEmailCapture({ hook, formStage }: {
  hook: GuestEmailHook;
  formStage?: number;
}) {
  const { email, setEmail, emailError, setEmailError, state, helperText, handleSubmit } = hook;
  const box = emailBox(state, !!hook.gateSkipped);
  const ids = useId();

  if (!box) return null;

  const reminders = box === 'reminders';

  return (
    <div className={`email-capture no-print${emailPulses(box, formStage) ? ' field-attention' : ''}`}>
      {reminders && <label htmlFor="reminderEmail" className="email-capture-label">{REMINDER_SIGNUP_LABEL}</label>}
      <p className="email-guest-helper" id={`${ids}-helper`}>{reminders ? REMINDER_SIGNUP_HELPER : helperText}</p>
      <div className="email-capture-row">
        <input
          type="email"
          id={reminders ? 'reminderEmail' : formStage !== undefined ? 'guestEmail' : undefined}
          aria-label={reminders ? undefined : 'Email for your PDF'}
          aria-describedby={describedBy(`${ids}-helper`, emailError && `${ids}-error`)}
          aria-invalid={!!emailError}
          placeholder="Email"
          value={email}
          readOnly={state === 'sending'}
          onChange={(e) => { setEmail(e.target.value); setEmailError(''); }}
          onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
          className={emailError ? 'error' : ''}
        />
        <button
          type="button"
          className="btn-primary"
          onClick={handleSubmit}
          disabled={state === 'sending'}
        >
          {state === 'sending' ? 'Sending...' : reminders ? REMINDER_SIGNUP_BUTTON : GUEST_CAPTURE_BUTTON_LABEL}
        </button>
      </div>
      {emailError && <span className="email-capture-error" id={`${ids}-error`} role="alert">{emailError}</span>}
    </div>
  );
}

export function PlanPdf({ mode, formStage, capture, print, onPrint, onCapturePrint }: {
  mode: ReturnType<typeof pdfBox>; formStage?: number; capture: EmailCaptureState;
  print: PrintState; onPrint: (at: PdfButton) => void; onCapturePrint: () => Promise<void>;
}) {
  const guestEmailHook = useGuestEmailCapture(onCapturePrint, capture);
  const saving = print.phase !== 'idle' && print.at === 'bottom';
  const pdfBlocked = print.phase === 'idle' ? print.blocked : null;
  const printLabel = saving ? 'Loading...' : 'Save as PDF';
  const box = mode.email && <GuestEmailCapture hook={guestEmailHook} formStage={formStage} />;
  if (!box && !mode.save) return null;
  return (
    <div className="mh-pdf">
      <div className="mh-export">
        {box}
        {capture.state === 'reminded' && <p className="email-guest-helper no-print" role="status">{REMINDER_SIGNUP_DONE}</p>}
        {mode.save && (
          <div className="report-actions no-print">
            <button type="button" className="action-btn" onClick={() => onPrint('bottom')} disabled={saving} title="Save your plan as a PDF">
              {printLabel}
            </button>
          </div>
        )}
      </div>
      <PdfNote show={mode.save && (pdfBlocked === 'bottom' || pdfBlocked === 'capture')} />
    </div>
  );
}
