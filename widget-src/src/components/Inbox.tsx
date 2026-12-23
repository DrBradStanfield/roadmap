import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { UnitSystem } from '@roadmap/health-core/units';
import { pageInbox, type InboxController } from '../storage/web-inbox';
import './Inbox.css';

function focusChanged(draw: () => void) {
  document.addEventListener('focusin', draw);
  document.addEventListener('focusout', draw);
  return () => {
    document.removeEventListener('focusin', draw);
    document.removeEventListener('focusout', draw);
  };
}

const typing = () => !!document.activeElement?.matches('textarea,input:not([type=checkbox],[type=radio]),[contenteditable=true]');

type Place = 'settings' | 'picker' | 'plan';
export default function Panel({ place, units }: { place: Place; units: UnitSystem }) {
  const controller = pageInbox(units);
  return controller ? <Inbox controller={controller} place={place}/> : null;
}

export function Inbox({ controller, place }: { controller: InboxController; place: Place }) {
  const editing = useSyncExternalStore(focusChanged, typing);
  const [asking, ask] = useState(false);
  useSyncExternalStore(controller.subscribe, controller.snapshot);
  useEffect(() => controller.mount(place), [controller, place]);
  const { settings, message, consent } = controller.view;
  // While someone types, the notice neither appears nor goes, so nothing moves under their finger.
  const shown = useRef(controller.view.line);
  if (!editing) shown.current = controller.view.line;
  const line = editing ? shown.current : controller.view.line;
  const { pending, run } = controller;
  if (!controller.visible()) return null;
  if (place === 'plan') return line && (
    <div className="hr-sync hr-page-notice inbox-notice" data-clarity-mask="true" aria-live="polite">
      {line.command && !line.label
        ? <button type="button" className="hr-sync-link" disabled={pending} onClick={() => void run(line.command!)}>{line.text}</button>
        : <span className="inbox-notice-text">{line.text}{line.detail && <span className="inbox-notice-files">{line.detail}</span>}</span>}
      {line.label && <button type="button" className="hr-sync-btn" disabled={pending}
        onClick={() => void run(line.command!)}>{line.label}</button>}
    </div>
  );
  if (asking && consent) return (
    <section className="hr-sync inbox-consent" data-clarity-mask="true">
      <h3>{consent.title}</h3>
      {consent.paragraphs.map(text => <p key={text}>{text}</p>)}
      <div className="inbox-consent-actions">
        <button type="button" className="upload-btn-primary" disabled={pending}
          onClick={() => { ask(false); void run('enable'); }}>{consent.accept}</button>
        <button type="button" className="hr-sync-link" disabled={pending} onClick={() => ask(false)}>{consent.cancel}</button>
      </div>
    </section>
  );
  if (place === 'picker') return consent && <button type="button" className="upload-connect-skip"
    disabled={pending} onClick={() => ask(true)}>{settings.label}</button>;
  if (settings.checked === null) return message && (
    <button type="button" className="hr-sync-link" disabled={pending} onClick={() => void run('open')}>{message}</button>
  );
  return (
    <label className="hr-sync inbox-switch">
      <span>{settings.label}</span>
      <input type="checkbox" role="switch" checked={settings.checked} disabled={pending && !settings.checked}
        onChange={() => settings.checked ? void controller.end('off') : ask(true)}/>
    </label>
  );
}
