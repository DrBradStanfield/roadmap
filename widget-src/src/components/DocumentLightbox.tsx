import { useEffect, useId, useMemo, useReducer, useState } from 'react';
import { createPortal } from 'react-dom';
import { deleteDocument, getShownErase, readDocumentFile } from '../lib/roadmap-data';
import { DOCUMENT_TYPE_LABELS } from '@roadmap/health-core/document-path';
import { formatDocumentDate } from '../lib/document-format';
import { originalPreview } from '@roadmap/health-core/file-kinds';
import type { DocumentView } from '@roadmap/health-core/document-save';
import { deleteTransition, originalTransition } from '@roadmap/health-core/document-original';
import { renderDocumentMarkdown } from '../lib/markdown';
import { useIsMobile } from '../lib/useIsMobile';
import { useModalDialog } from '../lib/use-dialog';
import './DocumentLightbox.css';

// Give a new tab or a download time to take the blob before revoking.
const revokeLater = (url: string) => { setTimeout(() => URL.revokeObjectURL(url), 60_000); };

// The link replaces the pressed button. Take the focus only if nothing else has it.
const takeFocus = (link: HTMLAnchorElement | null) => { if (document.activeElement === document.body) link?.focus(); };

interface DocumentLightboxProps {
  doc: DocumentView;
  /** The row to return focus to on close. */
  opener?: HTMLElement | null;
  onClose: () => void;
  onDeleted?: (docId: string) => void;
}

export function DocumentLightbox({ doc, opener = null, onClose, onDeleted }: DocumentLightboxProps) {
  const [deleteStep, sendDelete] = useReducer(deleteTransition, 'idle');
  const [original, sendOriginal] = useReducer(originalTransition, 'idle');
  const [readUrl, setReadUrl] = useState<string | null>(null);
  useEffect(() => () => { if (readUrl) revokeLater(readUrl); }, [readUrl]);
  const isMobile = useIsMobile(768);

  const dialogRef = useModalDialog(opener);
  const titleId = useId();

  const renderedHtml = useMemo(() => {
    try {
      return renderDocumentMarkdown(doc.contentMd, doc.title ?? null);
    } catch {
      return `<pre style="white-space:pre-wrap">${doc.contentMd.replace(/</g, '&lt;')}</pre>`;
    }
  }, [doc.contentMd, doc.title]);

  // v1 documents lack fileRef.
  const handleViewOriginal = async () => {
    if (!doc.fileRef || original === 'opening') return;
    sendOriginal('open');
    const blob = await readDocumentFile(doc.fileRef, doc.contentHash).catch(() => null);
    if (!dialogRef.current) return;
    if (!blob) {
      sendOriginal('missing');
      return;
    }
    sendOriginal('opened');
    // Open only vetted passive types, retyped by the shared table. Download everything else.
    // SVG or HTML could run script with this page's origin.
    const type = originalPreview(doc.fileRef, doc.mimeType, blob.type)?.type;
    const url = URL.createObjectURL(new Blob([blob], { type: type ?? 'application/octet-stream' }));
    if (type) {
      // A slow read outlasts the press and the browser blocks the tab. `noopener` hides that, so always leave a link.
      window.open(url, '_blank', 'noopener');
      setReadUrl(url);
    } else {
      const link = document.createElement('a');
      link.setAttribute('data-clarity-mask', 'true');
      link.href = url;
      link.download = doc.fileRef.split('/').pop() || 'document';
      document.body.appendChild(link);
      link.click();
      link.remove();
      revokeLater(url);
    }
  };

  const handleDelete = async () => {
    sendDelete('press');
    if (deleteStep !== 'confirming') return;
    // Use the erase shown at the confirmation press.
    const success = await deleteDocument(doc.id, getShownErase()).catch(() => false);
    if (success) {
      onDeleted?.(doc.id);
      onClose();
    }
    sendDelete(success ? 'settled' : 'refused');
  };

  // Outside the widget root the dialog needs its own Clarity mask.
  return createPortal((
    <dialog ref={dialogRef} className="upload-modal-backdrop doc-lightbox-dialog" aria-labelledby={titleId} data-clarity-mask="true"
      onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`upload-modal doc-lightbox${isMobile ? ' upload-modal--mobile' : ''}`}>
        <div className="upload-modal-header">
          <div className="doc-lightbox-title-row">
            <span className={`review-doc-type-badge review-doc-type--${doc.documentType}`}>
              {DOCUMENT_TYPE_LABELS[doc.documentType] || doc.documentType}
            </span>
            <h3 id={titleId} tabIndex={-1} data-initial-focus>{(doc.title ?? '').trim() || 'Untitled'}</h3>
          </div>
          <button className="upload-modal-close" onClick={onClose} aria-label="Close">&times;</button>
        </div>

        <div className="doc-lightbox-date">
          {formatDocumentDate(doc.documentDate)}
          {doc.sourceFileName && (
            <span className="doc-lightbox-filename"> — {doc.sourceFileName}</span>
          )}
        </div>

        <div
          className="doc-lightbox-content"
          dangerouslySetInnerHTML={{ __html: renderedHtml }}
        />

        <div className="doc-lightbox-footer">
          {readUrl ? (
            <a className="doc-view-original-btn" href={readUrl} target="_blank" rel="noopener" ref={takeFocus}>View original file</a>
          ) : doc.fileRef && (
            <button className="doc-view-original-btn" onClick={handleViewOriginal} disabled={original === 'opening'}>
              {original === 'opening' ? 'Opening…' : 'View original file'}
            </button>
          )}
          {original === 'failed' && <span className="doc-view-original-error" role="alert">Could not load the original file from your cloud storage.</span>}
          {deleteStep === 'failed' && <span className="doc-view-original-error" role="alert">Could not delete this document. Please try again.</span>}
          <button
            className={`doc-delete-btn${deleteStep === 'confirming' || deleteStep === 'deleting' ? ' doc-delete-btn--confirm' : ''}`}
            onClick={handleDelete}
            disabled={deleteStep === 'deleting'}
          >
            {deleteStep === 'deleting' ? 'Deleting...' : deleteStep === 'confirming' ? 'Confirm Delete' : 'Delete Document'}
          </button>
        </div>
      </div>
    </dialog>
  ), document.body);
}
