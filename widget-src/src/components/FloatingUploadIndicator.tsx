import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { UploadPhase } from '../hooks/useUploadFlow';

/** Portaled to body so position:fixed resolves against the viewport, not the transformed .health-tool ancestor. */
export function FloatingUploadIndicator({ progress, phase, onClick, buttonRef }: {
  progress: { current: number; total: number; fileName: string };
  phase: UploadPhase;
  onClick: () => void;
  buttonRef?: RefObject<HTMLDivElement>;
}) {
  const label = phase === 'readFailed' || phase === 'saveFailed' ? 'Upload needs attention. Click to open'
    : phase === 'saving' ? 'Saving health records. Click to open'
    : phase === 'done' ? 'Health records saved. Click to open'
    : phase === 'reviewing' ? 'Ready for review. Click to open'
    : 'Processing health records...';
  return createPortal((
    <div ref={buttonRef} className="floating-upload-indicator" data-clarity-mask="true" onClick={onClick} role="button" tabIndex={0}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}>
      <div className="floating-upload-text">{label}</div>
      {phase === 'reading' && (
        <div className="floating-upload-bar">
          <div className="floating-upload-fill upload-progress-fill--smooth" style={{ width: `${progress.current}%` }}>&nbsp;</div>
        </div>
      )}
    </div>
  ), document.body);
}
