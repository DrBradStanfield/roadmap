import React, { useEffect, useReducer, useRef, useState } from 'react';
import { sendFeedback } from '../lib/server-api';
import { focusDropped } from '../lib/dropped-focus';

// Only the current send's answer counts. Ignore replies after Cancel or a newer send.
// afterThanks lets the link take back dropped focus without stealing it from elsewhere.
export type FeedbackMode =
  | { kind: 'closed'; afterThanks?: true } | { kind: 'open' } | { kind: 'sending'; sendId: symbol } | { kind: 'failed'; outcome?: 'unknown' } | { kind: 'sent' };
export type FeedbackEvent =
  | { type: 'expand' } | { type: 'close' } | { type: 'thanked' }
  | { type: 'send' | 'sendFailed' | 'sendOk'; sendId: symbol; outcome?: 'unknown' };

export function feedbackTransition(state: FeedbackMode, event: FeedbackEvent): FeedbackMode {
  const { kind } = state;
  switch (event.type) {
    case 'expand': return kind === 'closed' ? { kind: 'open' } : state;
    case 'close': return kind === 'open' || kind === 'sending' || kind === 'failed' ? { kind: 'closed' } : state;
    case 'send': return kind === 'open' || kind === 'failed' ? { kind: 'sending', sendId: event.sendId } : state;
    case 'thanked': return kind === 'sent' ? { kind: 'closed', afterThanks: true } : state;
  }
  if (kind !== 'sending' || state.sendId !== event.sendId) return state;
  if (event.outcome) return { kind: 'failed', outcome: event.outcome };
  return { kind: event.type === 'sendOk' ? 'sent' : 'failed' };
}

const THANKS = 'Thank you for your feedback!';

function takeDroppedFocus(el: HTMLElement) {
  if (focusDropped(el)) el.focus({ preventScroll: true });
}

// Mount the status region before sending. A host theme may hide p:empty.
function SentRegion({ sent }: { sent: boolean }) {
  return <p className="hr-sr-only" role="status">{sent ? THANKS : '\u00a0'}</p>;
}

interface FeedbackFormProps {
  initialExpanded?: boolean;
  onClose?: () => void;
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
  // A new onClose each render must not restart the thank-you timer.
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
    if (success === 'unknown') return send({ type: 'sendFailed', outcome: success, sendId });
    send({ type: success ? 'sendOk' : 'sendFailed', sendId });
  }

  const sourceLink = showSourceLink && (
    <a href="https://github.com/DrBradStanfield/roadmap" target="_blank" rel="noopener noreferrer" className="source-code-link">
      View source code
    </a>
  );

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
          {sourceLink}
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
              readOnly={mode.kind === 'sending'}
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
              readOnly={mode.kind === 'sending'}
              placeholder="Your feedback..."
              required
              maxLength={2000}
              rows={4}
            />
          </label>
          {mode.kind === 'failed' && (
            <p className="feedback-error" role="alert">{mode.outcome === 'unknown' ? 'Your feedback may not have been sent. Please try again.' : 'Failed to send. Please try again.'}</p>
          )}
          <div className="feedback-actions">
            <button
              type="submit"
              className="btn-primary feedback-submit"
              disabled={!filled}
              // Use aria-disabled while sending so focus stays on Send (disabled drops focus).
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
          {sourceLink}
        </form>
      )}
      <SentRegion sent={mode.kind === 'sent'} />
    </div>
  );
}
