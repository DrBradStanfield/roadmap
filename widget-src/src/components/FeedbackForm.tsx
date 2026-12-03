import React, { useEffect, useReducer, useRef, useState } from 'react';
import { sendFeedback } from '../lib/server-api';
import { focusDropped } from '../lib/dropped-focus';

/**
 * The form's mode (US-19 AC3): closed (the "Send feedback" link), open, sending, failed (open,
 * saying so) or sent (the thank-you, which closes itself after 3 s). Sending names its send, and
 * an answer counts only for the send it names, so one that ends after Cancel, or while a newer
 * send runs, changes nothing. Closed after the thank-you says so, so the link takes back the focus
 * the thank-you held (AC4).
 */
export type FeedbackMode =
  | { kind: 'closed'; afterThanks?: true } | { kind: 'open' } | { kind: 'sending'; sendId: symbol } | { kind: 'failed' } | { kind: 'sent' };
export type FeedbackEvent =
  | { type: 'expand' } | { type: 'close' } | { type: 'thanked' }
  | { type: 'send' | 'sendFailed' | 'sendOk'; sendId: symbol };

export function feedbackTransition(state: FeedbackMode, event: FeedbackEvent): FeedbackMode {
  const { kind } = state;
  switch (event.type) {
    case 'expand': return kind === 'closed' ? { kind: 'open' } : state;
    case 'close': return kind === 'open' || kind === 'sending' || kind === 'failed' ? { kind: 'closed' } : state;
    case 'send': return kind === 'open' || kind === 'failed' ? { kind: 'sending', sendId: event.sendId } : state;
    case 'thanked': return kind === 'sent' ? { kind: 'closed', afterThanks: true } : state;
  }
  if (kind !== 'sending' || state.sendId !== event.sendId) return state;
  return { kind: event.type === 'sendOk' ? 'sent' : 'failed' };
}

const THANKS = 'Thank you for your feedback!';

/** US-19 AC3a/AC4: the thank-you, then the link, take a dropped focus (on the page or a container of theirs), never focus held elsewhere, and never scroll. */
function takeDroppedFocus(el: HTMLElement) {
  if (focusDropped(el)) el.focus({ preventScroll: true });
}

/** US-19 AC3a: one status region, there before any send, filled only when one succeeds. A nbsp holds it: a theme may hide p:empty. */
function SentRegion({ sent }: { sent: boolean }) {
  return <p className="hr-sr-only" role="status">{sent ? THANKS : '\u00a0'}</p>;
}

interface FeedbackFormProps {
  /** Start with the form expanded (no toggle button shown). */
  initialExpanded?: boolean;
  /** Called when the form is closed/cancelled. */
  onClose?: () => void;
  /** Show the "View source code" link. Default true. */
  showSourceLink?: boolean;
}

export function FeedbackForm({ initialExpanded = false, onClose, showSourceLink = true }: FeedbackFormProps) {
  const [mode, send] = useReducer(feedbackTransition, { kind: initialExpanded ? 'open' : 'closed' });
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');

  const formRef = useRef<HTMLFormElement>(null);
  const formShown = mode.kind === 'open' || mode.kind === 'sending' || mode.kind === 'failed';
  const filled = email.trim() !== '' && message.trim() !== '';
  const canSubmit = filled && mode.kind !== 'sending';
  // The latest onClose, so a parent's new callback each render does not restart the thank-you.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const thanksRef = useRef<HTMLParagraphElement>(null);
  const linkRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (formShown) {
      requestAnimationFrame(() => {
        formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
    }
  }, [formShown]);

  // A sent message empties the form; the thank-you closes it after 3 s and, gone with the form, never fires.
  useEffect(() => {
    if (mode.kind !== 'sent') return;
    takeDroppedFocus(thanksRef.current!);
    setEmail('');
    setMessage('');
    const timer = setTimeout(() => { send({ type: 'thanked' }); onCloseRef.current?.(); }, 3000);
    return () => clearTimeout(timer);
  }, [mode.kind]);

  useEffect(() => {
    if (mode.kind === 'closed' && mode.afterThanks) takeDroppedFocus(linkRef.current!);
  }, [mode]);

  function handleClose() {
    send({ type: 'close' });
    onClose?.();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;

    const sendId = Symbol('feedback-send');
    send({ type: 'send', sendId });
    const success = await sendFeedback(email.trim(), message.trim());
    send({ type: success ? 'sendOk' : 'sendFailed', sendId });
  }

  return (
    <div className="feedback-section" id={initialExpanded ? undefined : 'health-feedback'}>
      {mode.kind === 'sent' ? (
        <p ref={thanksRef} className="feedback-success" tabIndex={-1}>{THANKS}</p>
      ) : !formShown ? (
        <div className="feedback-links">
          <button
            ref={linkRef}
            type="button"
            className="feedback-btn"
            onClick={() => send({ type: 'expand' })}
          >
            Send feedback
          </button>
          {showSourceLink && (
            <a
              href="https://github.com/DrBradStanfield/roadmap"
              target="_blank"
              rel="noopener noreferrer"
              className="source-code-link"
            >
              View source code
            </a>
          )}
        </div>
      ) : (
        <form ref={formRef} className="feedback-form" onSubmit={handleSubmit}>
          <label className="feedback-label">
            Email
            <input
              type="email"
              className="feedback-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="your@email.com"
              required
              maxLength={200}
            />
          </label>
          <label className="feedback-label">
            Message
            <textarea
              className="feedback-textarea"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Your feedback..."
              required
              maxLength={2000}
              rows={4}
            />
          </label>
          {mode.kind === 'failed' && (
            <p className="feedback-error" role="alert">Failed to send. Please try again.</p>
          )}
          <div className="feedback-actions">
            <button
              type="submit"
              className="btn-primary feedback-submit"
              disabled={!filled}
              // US-19 AC3a: while sending, unavailable but not disabled, so a focus on Send stays (a disabled one drops it)
              aria-disabled={mode.kind === 'sending'}
            >
              {mode.kind === 'sending' ? 'Sending...' : 'Send'}
            </button>
            <button
              type="button"
              className="feedback-cancel"
              onClick={handleClose}
            >
              Cancel
            </button>
          </div>
          {showSourceLink && (
            <a
              href="https://github.com/DrBradStanfield/roadmap"
              target="_blank"
              rel="noopener noreferrer"
              className="source-code-link"
            >
              View source code
            </a>
          )}
        </form>
      )}
      <SentRegion sent={mode.kind === 'sent'} />
    </div>
  );
}
