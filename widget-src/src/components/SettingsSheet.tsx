// Keep settings inside the widget's Clarity mask and erase lock.
// A fixed overlay under the transformed root would not cover the viewport.
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Glyph } from './icons';

export function PersonButton({ onClick, buttonRef, open }: { onClick: () => void; buttonRef?: RefObject<HTMLButtonElement>; open: boolean }) {
  return (
    <button type="button" className="mh-person-btn no-print" aria-label="Settings" aria-expanded={open} onClick={onClick} ref={buttonRef}>
      <Glyph name="person" size={28}/>
    </button>
  );
}

// Omit onClose for the phone's Account tab so the title leaves focus on the tab.
// action holds the record location or reconnect control.
export function SettingsSheet({ onClose, action, children }: { onClose?: () => void; action?: ReactNode; children: ReactNode }) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const sheet = !!onClose;
  useEffect(() => { if (sheet) titleRef.current?.focus(); }, [sheet]);
  // Escape bubbles through React portals. Leave it to any open dialog or aria-modal.
  const onKeyDown = (e: KeyboardEvent) => {
    if (onClose && e.key === 'Escape' && !document.querySelector('dialog[open], [aria-modal="true"]')) onClose();
  };
  return (
    <section className="md-page mh-settings" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <div className="mh-settings-head">
        <h2 className="health-section-title mh-settings-title" id={titleId} tabIndex={-1} ref={titleRef}>{sheet ? 'Settings' : 'Account'}</h2>
        {onClose ? <button type="button" className="md-back mh-settings-done" onClick={onClose}>Done</button> : action && <div className="mh-header-actions">{action}</div>}
      </div>
      {children}
    </section>
  );
}
