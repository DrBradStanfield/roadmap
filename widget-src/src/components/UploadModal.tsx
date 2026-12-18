import { useRef, useEffect, useId, useMemo, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { UnitSystem, MetricType } from '@roadmap/health-core/units';
import { UPLOAD_EXPLAINER_TEXT } from '@roadmap/health-core/upload-text';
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

interface UploadModalProps {
  unitSystem: UnitSystem;
  metricUnitOverrides?: Partial<Record<MetricType, UnitSystem>>;
  /** useUnits' `setFieldUnit`: a row's unit press sets the unit its chip names (US-34 AC7a). */
  onSetFieldUnit?: (field: string, to: UnitSystem) => void;
  /** The page's re-read, after a Save's commit landed. */
  onComplete: () => void | Promise<void>;
  onStart?: () => Promise<void>;
  onClose: () => void;
  /** The cards' screening age, for a letter's screening box (US-06 AC5, US-13 AC6, US-23 AC6c). */
  age?: number;
  sex?: 'male' | 'female';
  /** Visibility does not end the session or discard review drafts. */
  open: boolean;
  /** The control that opened the window, the click's `currentTarget` (Safari does not focus a clicked button,
   *  so `document.activeElement` is not it); none for the floating indicator. Read when the window opens. */
  opener?: HTMLElement | null;
  onOpen: () => void;
}

/** HealthTool's upload window state: hidden, or open from a control (US-12 AC4a). */
export type UploadOpen = false | { opener: HTMLElement | null };

/** Enter or Space on the drop zone opens the file chooser, as a click does (US-12 AC1b). */
function browseOnKey(e: React.KeyboardEvent, input: HTMLInputElement | null): void {
  if (!opensRow(e)) return;
  e.preventDefault();
  input?.click();
}

export function UploadModal({ unitSystem, metricUnitOverrides, onSetFieldUnit, onComplete, onStart, onClose, age, sex, open, opener, onOpen }: UploadModalProps) {
  const person = useMemo(() => (age === undefined && sex === undefined ? undefined : { age, sex }), [age, sex]);
  const flow = useUploadFlow({ unitSystem, onComplete, onStart, onClose, person });
  const { phase, files, notices, progress, readError, skipArchive, engine } = flow;
  const picking = phase === 'picking' || phase === 'readFailed';
  // The list shows the files as each is read, the review, the Save and its done screen (US-12 AC26), drawn with the engine.
  const listed = phase === 'reading' || phase === 'reviewing' || phase === 'saving' || phase === 'saveFailed' || phase === 'done';
  const handleClose = flow.close;
  // A review that Cancel discards sends its counts; × and Escape only hide it, to
  // resume (US-12 AC4). The flow sends one per review, none while a Save runs (US-13 AC13).
  const handleDiscard = (counts?: ProductEventMetadata) => {
    if (phase === 'reviewing' || phase === 'saveFailed') flow.endReview(counts);
    flow.discard();
  };
  // Connect-first gate (decision record: encourage, don't block). 'device-only'
  // + not skipped → show the connect panel instead of the dropzone.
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
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
      else if (e.key === 'Tab') keepTabInWindow(dialogRef.current!, e);
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [handleClose, open]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    flow.pick(e.dataTransfer.files);
  };

  // Portal to body so position:fixed resolves against the viewport — the
  // .health-tool container has a transform/contain that would otherwise pin
  // the modal inside the (very tall) widget root instead of the viewport.
  return <>
    {!open && phase !== 'picking' && <FloatingUploadIndicator progress={progress} phase={phase} onClick={onOpen} buttonRef={indicatorRef} />}
    {createPortal((
    <div className="upload-modal-backdrop" data-clarity-mask="true" style={!open ? { display: 'none' } : undefined} onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }}>
      <div ref={dialogRef} className={`upload-modal${isMobile ? ' upload-modal--mobile' : ''}`} role="dialog" aria-modal={open} aria-labelledby={titleId}>
        <div className="upload-modal-header">
          <h3 id={titleId} ref={titleRef} tabIndex={-1}>Upload Health Records</h3>
          <button className="upload-modal-close" onClick={handleClose} aria-label="Close">&times;</button>
        </div>

        <div className="upload-modal-body">
          {/* What the upload is, before anything is picked (US-12 AC32): 'picking' has no read error, and a pick
              whose every file was refused leaves its notices, which take the explainer's place. */}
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
              {readError && <p className="upload-error">{readError}</p>}
              <FileNotices notices={notices} />
            </div>
          )}

          {listed && <FileNotices notices={flow.heldNotices} />}
          {listed && (
            // A review that throws while rendering is never a dead widget (US-13 AC9).
            <ErrorBoundary feature="upload_review" fallback={
              <div className="upload-review-error" role="alert">
                <p>Something went wrong showing these results. Your file was read; please try again.</p>
                <button type="button" className="btn-primary" onClick={() => handleDiscard()}>Cancel</button>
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
    </div>
  ), document.body)}
  </>;
}

/** The window's controls Tab reaches, in page order: not disabled, and shown (a `display: none` one is not, nor one
 *  the browser's `checkVisibility` says is hidden). */
function tabStops(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
    .filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && getComputedStyle(el).display !== 'none' && el.checkVisibility?.() !== false);
}

/** US-12 AC4b: Tab on the window's last control goes round to its first, and Shift+Tab on its first (or on the title
 *  before it) to its last; a focus the page body holds goes in too. In between, the browser moves it. A focus
 *  outside the window, such as a dialog opened over it, keeps its own Tab. */
function keepTabInWindow(dialog: HTMLElement, e: KeyboardEvent): void {
  const now = document.activeElement ?? document.body;
  if (now !== document.body && !dialog.contains(now)) return;
  const stops = tabStops(dialog);
  const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
  const past = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  if (now !== document.body && now !== edge && !(edge.compareDocumentPosition(now) & past)) return;
  e.preventDefault();
  (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
}

/** US-12 AC4a: opening the window moves the focus to its title. Hiding or removing it gives
 *  the focus back to the control that opened it, unless the focus has since gone somewhere
 *  outside the window (another dialog it opened). When no control did, or it has left the page
 *  (the floating indicator leaves as the window shows), the focus goes to the floating
 *  indicator if hiding shows it. Neither move scrolls the page. */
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
