import { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { UPLOAD_LABS_LABEL, REFUSED_TEXT, UPLOAD_TEXT } from '@roadmap/health-core/upload-text';
import { useIsMobile } from '../lib/useIsMobile';
import { useModalDialog } from '../lib/use-dialog';

/** The upload window's frame a press opens at once while the window's code loads (US-12 AC34): the window's title
 *  with the reading screen's "Preparing upload..." and its Cancel, as the window drew while its old bundle loaded;
 *  when the code lands the window takes its place. `failed`: the code would not load, so the frame says what a failed
 *  upload has always said (REFUSED_TEXT.server); the next press loads it again. A modal <dialog>, as the document
 *  viewer is (useModalDialog), without its scroll lock: the focus goes to the title, Escape closes it, and closing
 *  gives the focus back to the control pressed (US-12 AC4a). Closing leaves the load running. */
export function UploadShell({ mode, opener, onClose }: { mode: 'loading' | 'failed'; opener: HTMLElement | null; onClose: () => void }) {
  // No scroll lock: the window it stands in for has none, so the page never moves at the swap.
  const dialogRef = useModalDialog(opener, { lockScroll: false });
  const titleId = useId();
  const isMobile = useIsMobile(768);
  // The failure takes Cancel away: a focus on it, or anywhere in the frame, goes to the title, not to the page.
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
