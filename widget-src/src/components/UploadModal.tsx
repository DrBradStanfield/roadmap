import { InboxSlot } from '../lib/inbox-slot';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import Panel from './Inbox';
import { useLayoutEffect, useRef, useEffect, useId, useMemo, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { UnitSystem, MetricType } from '@roadmap/health-core/units';
import { declineLabel, UPLOAD_LABS_LABEL, UPLOAD_EXPLAINER_TEXT } from '@roadmap/health-core/upload-text';
import { FileNotices } from './UploadNotices';
import { UploadExplainer } from './UploadExplainer';
import { ErrorBoundary } from './ErrorBoundary';
import { FloatingUploadIndicator } from './FloatingUploadIndicator';
import { UploadReviewList } from './UploadReviewList';
import { useUploadFlow, MAX_FILES } from '../hooks/useUploadFlow';
import { getDocumentArchiveMode } from '../lib/roadmap-data';
import { useIsMobile } from '../lib/useIsMobile';
import { openBackendPicker } from '../lib/storage-notice';
import type { ProductEventMetadata } from '../lib/server-api';
import { opensRow } from '../lib/opens-row';

export const InboxPanel = SHOPIFY_SURFACE ? Panel : null;

interface UploadModalProps {
  unitSystem: UnitSystem;
  metricUnitOverrides?: Partial<Record<MetricType, UnitSystem>>;
  /** A row's unit press sets the unit its chip names. */
  onSetFieldUnit?: (field: string, to: UnitSystem) => void;
  /** The page's re-read, after a Save's commit landed. */
  onComplete: () => void | Promise<void>;
  onStart?: () => Promise<void>;
  onClose: () => void;
  /** The cards' screening age for a letter's screening box. */
  age?: number;
  sex?: 'male' | 'female';
  /** Visibility does not end the session or discard review drafts. */
  open: boolean;
  /** Pass the click's `currentTarget`. Safari does not focus a clicked button.
   *  No opener for the floating indicator. */
  opener?: HTMLElement | null;
  onOpen: () => void;
}

export type UploadOpen = false | { opener: HTMLElement | null };

function browseOnKey(e: React.KeyboardEvent, input: HTMLInputElement | null): void {
  if (!opensRow(e)) return;
  e.preventDefault();
  input?.click();
}

// A dropped file must never open in the tab over the review.
const ignoreFileDrop = (e: React.DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };

export function UploadModal({ unitSystem, metricUnitOverrides, onSetFieldUnit, onComplete, onStart, onClose, age, sex, open, opener, onOpen }: UploadModalProps) {
  const person = useMemo(() => (age === undefined && sex === undefined ? undefined : { age, sex }), [age, sex]);
  const flow = useUploadFlow({ unitSystem, onComplete, onStart, onClose, person });
  useLayoutEffect(() => SHOPIFY_SURFACE ? flow.connectInbox?.(open, onOpen) : undefined);
  const { phase, files, notices, progress, readError, skipArchive, engine } = flow;
  const picking = phase === 'picking' || phase === 'readFailed';
  const listed = phase === 'reading' || phase === 'reviewing' || phase === 'saving' || phase === 'saveFailed' || phase === 'done';
  const handleClose = flow.close;
  // Cancel discards the review, or declines an Inbox one. × and Escape only hide it.
  const handleDiscard = (counts?: ProductEventMetadata) => {
    if (phase === 'reviewing' || phase === 'saveFailed') flow.endReview(counts);
    flow.discard();
  };
  const archiveMode = getDocumentArchiveMode();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile(768);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, opener, dialogRef, titleRef, indicatorRef);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') handleClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [handleClose, open]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    flow.pick(e.dataTransfer.files);
  };

  // The transform/contain on .health-tool would pin the modal inside the widget root.
  return <>
    {!open && phase !== 'picking' && <FloatingUploadIndicator progress={progress} phase={phase} onClick={onOpen} buttonRef={indicatorRef} />}
    {createPortal((
    <div className="upload-modal-backdrop" data-clarity-mask="true" style={!open ? { display: 'none' } : undefined} onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }}
      onDragOver={ignoreFileDrop} onDrop={ignoreFileDrop}>
      {/* WebKit skips buttons by default, but Tab reaches these empty stops. */}
      {open && <span tabIndex={0} onFocus={() => focusEnd(dialogRef.current!, 'last')} />}
      <div ref={dialogRef} className={`upload-modal${isMobile ? ' upload-modal--mobile' : ''}`} role="dialog" aria-modal={open} aria-labelledby={titleId}>
        <div className="upload-modal-header">
          <h3 id={titleId} ref={titleRef} tabIndex={-1}>{UPLOAD_LABS_LABEL}</h3>
          <button className="upload-modal-close" onClick={handleClose} aria-label="Close">&times;</button>
        </div>

        <div className="upload-modal-body">
          {phase === 'picking' && notices.length === 0 && <UploadExplainer reader={flow.reader} />}
          {picking && archiveMode === 'device-only' && !skipArchive && (
            <div className="upload-select upload-connect-first">
              <h3 className="upload-connect-title">{UPLOAD_EXPLAINER_TEXT.connectTitle}</h3>
              <p className="upload-connect-text">{UPLOAD_EXPLAINER_TEXT.connectText}</p>
              <button
                type="button"
                className="upload-btn-primary"
                onClick={() => {
                  onClose();
                  openBackendPicker();
                }}
              >
                {UPLOAD_EXPLAINER_TEXT.connectButton}
              </button>
              <button type="button" className="upload-connect-skip" onClick={flow.skipConnect}>
                {UPLOAD_EXPLAINER_TEXT.connectSkip}
              </button>
            </div>
          )}
          {picking && (archiveMode !== 'device-only' || skipArchive) && (
            <div className="upload-select">
              <div
                className="upload-dropzone"
                role="button"
                tabIndex={0}
                onDrop={handleDrop}
                onDragOver={(e) => e.preventDefault()}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => browseOnKey(e, fileInputRef.current)}
              >
                <div className="upload-dropzone-icon" aria-hidden="true">&#128196;</div>
                <p className="upload-dropzone-text">Drop health records here, or click to browse</p>
                <p className="upload-dropzone-hint">PDF, JPG, PNG, DOCX, or ZIP &mdash; up to {MAX_FILES} files</p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.docx,.doc,.zip"
                multiple
                onChange={(e) => flow.pick(e.target.files)}
                style={{ display: 'none' }}
              />
              {files.length > 0 && (
                <div className="upload-file-list">
                  {files.map((f, i) => (
                    <div key={i} className="upload-file-item">
                      <span>{f.name}</span>
                      <span className="upload-file-size">{(f.size / 1024).toFixed(0)} KB</span>
                    </div>
                  ))}
                </div>
              )}
              {readError && <p className="upload-error" role="alert">{readError}</p>}
              <FileNotices notices={notices} />
            </div>
          )}
          {open && picking && <InboxSlot place="picker" units={unitSystem}/>}

          {listed && <FileNotices notices={flow.heldNotices} />}
          {listed && (
            <ErrorBoundary feature="upload_review" fallback={
              <div className="upload-review-error" role="alert">
                <p>Something went wrong showing these results. Your file was read; please try again.</p>
                <button type="button" className="btn-primary" onClick={() => handleDiscard()}>{declineLabel(flow.upload)}</button>
              </div>
            }>
            <UploadReviewList
              flow={flow} engine={engine} unitSystem={unitSystem} metricUnitOverrides={metricUnitOverrides}
              setFieldUnit={onSetFieldUnit} person={person} discard={handleDiscard}
            />
            </ErrorBoundary>
          )}
        </div>
      </div>
      {open && <span tabIndex={0} onFocus={() => focusEnd(dialogRef.current!, 'first')} />}
    </div>
  ), document.body)}
  </>;
}

function focusEnd(dialog: HTMLElement, end: 'first' | 'last'): void {
  const stops = [...dialog.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
    .filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && getComputedStyle(el).display !== 'none' && el.checkVisibility?.() !== false);
  stops[end === 'first' ? 0 : stops.length - 1]?.focus();
}

// Leave focus outside the window if another dialog has taken it.
function useDialogFocus(open: boolean, opener: HTMLElement | null | undefined, dialogRef: RefObject<HTMLElement>, titleRef: RefObject<HTMLElement>, indicatorRef: RefObject<HTMLElement>) {
  useEffect(() => {
    if (!open) return;
    titleRef.current?.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      const back = opener?.isConnected ? opener : indicatorRef.current;
      if (now === document.body || dialogRef.current?.contains(now)) back?.focus({ preventScroll: true });
    };
  }, [open]);
}
