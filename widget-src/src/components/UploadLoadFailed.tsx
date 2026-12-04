import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { REFUSED_TEXT } from '@roadmap/health-core/upload-text';
import { useIsMobile } from '../lib/useIsMobile';

/** The upload window's code would not load for a press (US-12 AC34): the window's frame and title with the words a
 *  failed upload has always said (REFUSED_TEXT.server). The next press of an upload control loads it again. Closing
 *  gives the focus back to the control pressed, as the window does (US-12 AC4a). */
export function UploadLoadFailed({ opener, onClose }: { opener: Element | null; onClose: () => void }) {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const isMobile = useIsMobile(768);
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener, onClose]);
  return createPortal((
    <div className="upload-modal-backdrop" data-clarity-mask="true" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`upload-modal${isMobile ? ' upload-modal--mobile' : ''}`} role="dialog" aria-modal aria-labelledby={titleId}>
        <div className="upload-modal-header">
          <h3 id={titleId} ref={titleRef} tabIndex={-1}>Upload Health Records</h3>
          <button className="upload-modal-close" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="upload-modal-body">
          <p className="upload-error" role="alert">{REFUSED_TEXT.server}</p>
        </div>
      </div>
    </div>
  ), document.body);
}
