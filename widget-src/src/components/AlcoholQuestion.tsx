import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { REDUCE_ALCOHOL_ID } from '@roadmap/health-core/suggestions';
import { ALCOHOL_DISMISS, alcoholChoices, alcoholQuestionMessage, alcoholQuestionTitle, stillDrinkLine } from '@roadmap/health-core/alcohol-question-words';
import type { AlcoholAnswer, Suggestion } from '@roadmap/health-core/types';
import { getBackendKind } from '../lib/roadmap-data';

// aboutYouRow means About you shows the Alcohol row. It is absent during onboarding.
// Use the form's debounced profile autosave so it keeps the erase state shown at the click.
export type AlcoholQuestion = { answer?: AlcoholAnswer; onAnswer: (answer: AlcoholAnswer) => void; aboutYouRow?: boolean };

export function alcoholDismiss(suggestion: Suggestion, question?: AlcoholQuestion) {
  return suggestion.id === REDUCE_ALCOHOL_ID && question ? <AlcoholDismiss drinks={question.answer === 'drinks'} onChoose={question.onAnswer} aboutYouRow={question.aboutYouRow} /> : null;
}

function keepTabIn(dialog: HTMLElement, e: KeyboardEvent) {
  const buttons = [...dialog.querySelectorAll<HTMLButtonElement>('button')];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  e.preventDefault();
  buttons[at < 0 ? 0 : (at + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus();
}

function useModalFocus(shown: boolean, dialogRef: RefObject<HTMLElement>, dismissRef: RefObject<HTMLElement>) {
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Tab' && dialogRef.current) keepTabIn(dialogRef.current, e); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      // If the answer removes the card, React has cleared the Dismiss ref by cleanup.
      dismissRef.current?.focus();
    };
  }, [shown]);
}

function AlcoholDismiss({ drinks, onChoose, aboutYouRow }: { drinks: boolean; onChoose: (answer: AlcoholAnswer) => void; aboutYouRow?: boolean }) {
  const [open, setOpen] = useState<false | 'ask' | 'stays'>(false);
  const firstRef = useRef<HTMLButtonElement>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(open !== false, dialogRef, dismissRef);

  useEffect(() => {
    if (!open) return;
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const choose = (choice: AlcoholAnswer) => { setOpen(false); onChoose(choice); };
  // A null answer means "I still drink". The 'stays' dialog explains why the card stays and saves nothing.
  const choices = alcoholChoices(drinks);

  return (
    <>
      <button ref={dismissRef} type="button" className="suggestion-dismiss no-print" onClick={(e) => { e.stopPropagation(); setOpen('ask'); }}>
        {ALCOHOL_DISMISS}
      </button>
      {/* Portal to body: transformed ancestors (.health-tool and the plan card) would trap the fixed backdrop. */}
      {open && createPortal(
        <div className="upload-modal-backdrop no-print" data-clarity-mask="true"
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div ref={dialogRef} className="upload-modal alcohol-dialog" role="dialog" aria-modal="true" aria-labelledby="alcohol-dialog-title"
            aria-describedby={open === 'ask' ? 'alcohol-dialog-message' : undefined}>
            {open === 'stays' ? (
              <>
                <p id="alcohol-dialog-title" className="alcohol-dialog-note">{stillDrinkLine(aboutYouRow)}</p>
                <button ref={firstRef} type="button" className="upload-btn-primary" onClick={() => setOpen(false)}>OK</button>
              </>
            ) : (
              <>
                <h3 id="alcohol-dialog-title" className="alcohol-dialog-title">{alcoholQuestionTitle(drinks)}</h3>
                <p id="alcohol-dialog-message" className="alcohol-dialog-note">{alcoholQuestionMessage(drinks, { inCloud: getBackendKind() === 'cloud', aboutYouRow })}</p>
                <div className="alcohol-dialog-actions">
                  {choices.map(({ label, answer }, i) => (
                    <button key={label} ref={i === 0 ? firstRef : undefined} type="button" className="upload-btn-primary"
                      onClick={() => (answer ? choose(answer) : setOpen('stays'))}>{label}</button>
                  ))}
                </div>
                <button type="button" className="upload-connect-skip" onClick={() => setOpen(false)}>Cancel</button>
              </>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
