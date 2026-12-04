import { useId } from 'react';
import { createPortal } from 'react-dom';
import { REFUSED_TEXT } from '@roadmap/health-core/upload-text';
import { useIsMobile } from '../lib/useIsMobile';
import { useModalDialog } from '../lib/use-dialog';

/** The upload window's code would not load for a press (US-12 AC34): the window's frame and title with the words a
 *  failed upload has always said (REFUSED_TEXT.server). The next press of an upload control loads it again. A modal
 *  <dialog>, as the document viewer is (useModalDialog): the focus goes to the title, Escape closes it, and closing
 *  gives the focus back to the control pressed (US-12 AC4a). */
export function UploadLoadFailed({ opener, onClose }: { opener: Element | null; onClose: () => void }) {
  const dialogRef = useModalDialog(opener instanceof HTMLElement ? opener : null);
  const titleId = useId();
  const isMobile = useIsMobile(768);
  return createPortal((
    <dialog ref={dialogRef} className="upload-modal-backdrop doc-lightbox-dialog" aria-labelledby={titleId} data-clarity-mask="true"
      onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`upload-modal${isMobile ? ' upload-modal--mobile' : ''}`}>
        <div className="upload-modal-header">
          <h3 id={titleId} tabIndex={-1} data-initial-focus>Upload Health Records</h3>
          <button className="upload-modal-close" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="upload-modal-body">
          <p className="upload-error" role="alert">{REFUSED_TEXT.server}</p>
        </div>
      </div>
    </dialog>
  ), document.body);
}
