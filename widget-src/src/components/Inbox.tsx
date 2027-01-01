import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { UnitSystem } from '@roadmap/health-core/units';
import { pageInbox, type InboxController } from '../storage/web-inbox';
import { useModalDialog } from '../lib/use-dialog';
import './Inbox.css';

function focusChanged(draw: () => void) {
  const observer = new MutationObserver(draw);
  observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['open', 'aria-modal', 'hidden'] });
  const events = new AbortController();
  for (const name of ['focusin', 'focusout']) document.addEventListener(name, draw, { signal: events.signal });
  return () => { observer.disconnect(); events.abort(); };
}

const occupied = () => !!document.activeElement?.closest('textarea,input:not([type=checkbox],[type=radio]),[contenteditable]:not([contenteditable=false])')
  || [...document.querySelectorAll('dialog[open]:not(.inbox-consent),[role=dialog]:not([aria-modal=false]),[role=alertdialog],[aria-modal=true]')]
    .some(dialog => dialog.checkVisibility?.({ visibilityProperty: true }) ?? !dialog.closest('[hidden]'));

function Question({ controller, opener }: { controller: InboxController; opener: HTMLElement }) {
  const ref = useModalDialog(opener);
  const consent = controller.view.consent!;
  const cancel = () => void controller.end('off');
  return <dialog ref={ref} className="mh-sheet inbox-consent" aria-label={consent.title} onCancel={cancel}>
    <h3 tabIndex={-1} data-initial-focus>{consent.title}</h3>
    {consent.paragraphs.map(text => <p key={text}>{text}</p>)}
    <div className="inbox-consent-actions">
      <button type="button" className="upload-btn-primary" disabled={controller.pending}
        onClick={() => void controller.run('enable')}>{consent.accept}</button>
      <button type="button" className="hr-sync-link" onClick={cancel}>{consent.cancel}</button>
    </div>
  </dialog>;
}

type Place = 'settings' | 'picker' | 'plan';
export default function Panel({ place, units }: { place: Place; units: UnitSystem }) {
  const controller = pageInbox(units);
  return controller ? <Inbox controller={controller} place={place}/> : null;
}

export function Inbox({ controller, place }: { controller: InboxController; place: Place }) {
  const editing = useSyncExternalStore(focusChanged, occupied);
  useSyncExternalStore(controller.subscribe, controller.snapshot);
  useEffect(() => controller.mount(place), [controller, place]);
  const { settings, picker, ask, message, storageError } = controller.view;
  // While someone types, the notice neither appears nor goes, so nothing moves under their finger.
  const shown = useRef(controller.view.line);
  if (!editing) shown.current = controller.view.line;
  const line = shown.current;
  const { pending, run } = controller;
  const [inboxSwitch, setInboxSwitch] = useState<HTMLElement | null>(null);
  if (!controller.visible()) return null;
  const question = (opener: HTMLElement) => ask && !editing && <Question controller={controller} opener={opener}/>;
  // In the plan the question opens by itself, or from a line it replaces. Closing it returns to what held the focus.
  if (place === 'plan') return (settings.checked && question(document.activeElement as HTMLElement)) || line && (
    <div className="hr-sync hr-page-notice inbox-notice" data-clarity-mask="true" aria-live="polite">
      {line.command && !line.label
        ? <button type="button" className="hr-sync-link" disabled={pending} onClick={() => void run(line.command!)}>{line.text}</button>
        : <span className="inbox-notice-text">{line.text}</span>}
      {line.label && <button type="button" className="hr-sync-btn" disabled={pending}
        onClick={() => void run(line.command!)}>{line.label}</button>}
    </div>
  );
  if (place !== 'settings') return place === 'picker' && picker ? <p>{picker}</p> : null;
  return <>
    {!settings.checked && inboxSwitch && question(inboxSwitch)}
    <label className="hr-sync inbox-switch">
      <span>{settings.label}</span>
      <input ref={setInboxSwitch} type="checkbox" role="switch" checked={settings.checked} disabled={pending && !settings.checked}
        onChange={() => settings.checked ? void controller.end('off') : void run('open')}/>
    </label>
    {(storageError ?? message) && <p role="alert">{storageError ?? message}</p>}
  </>;
}
