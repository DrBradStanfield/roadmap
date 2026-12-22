import { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { UPLOAD_LABS_LABEL, REFUSED_TEXT, UPLOAD_TEXT } from '@roadmap/health-core/upload-text';
import { useIsMobile } from '../lib/useIsMobile';
import { useModalDialog } from '../lib/use-dialog';

// Failed means the window code could not load. Closing leaves a pending load running.
export function UploadShell({ mode, opener, onClose }: { mode: 'loading' | 'failed'; opener: HTMLElement | null; onClose: () => void }) {
  // Match the upload window’s scroll lock setting to avoid a jump at the swap.
  const dialogRef = useModalDialog(opener, { lockScroll: false });
  const titleId = useId();
  const isMobile = useIsMobile(768);
  // Removing Cancel on failure can leave focus on the page.
  useEffect(() => {
    const dialog = dialogRef.current, now = document.activeElement;
    if (mode === 'failed' && dialog && (!now || now === document.body || dialog.contains(now))) dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
  }, [mode, dialogRef]);
  return createPortal((
    <dialog ref={dialogRef} className="upload-modal-backdrop doc-lightbox-dialog" aria-labelledby={titleId} data-clarity-mask="true"
      onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`upload-modal${isMobile ? ' upload-modal--mobile' : ''}`}>
        <div className="upload-modal-header">
          <h3 id={titleId} tabIndex={-1} data-initial-focus>{UPLOAD_LABS_LABEL}</h3>
          <button className="upload-modal-close" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="upload-modal-body">
          {mode === 'failed' ? <p className="upload-error" role="alert">{REFUSED_TEXT.server}</p> : (
            <div className="upload-processing">
              <div className="upload-progress-bar">
                <div className="upload-progress-fill upload-progress-fill--smooth" style={{ width: '0%' }}>&nbsp;</div>
              </div>
              <p className="upload-progress-file">{UPLOAD_TEXT.preparing}</p>
              <button className="btn-primary upload-cancel-btn" onClick={onClose}>{UPLOAD_TEXT.cancel}</button>
            </div>
          )}
        </div>
      </div>
    </dialog>
  ), document.body);
}
