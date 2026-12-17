/**
 * History lightbox host (standalone only). The widget's "View history" links
 * fire `hr:open-history` via the shim's openHistoryLightbox override (Brad's
 * call 2026-06-11: lightbox, not a separate page — /pages/health-history
 * doesn't exist off-Shopify). Native <dialog> like the backend picker.
 *
 * The host (this tiny listener) mounts eagerly; HistoryPanel — which drags the
 * chart library with it — lazy-loads on first open so the main bundle stays
 * light.
 */
import { Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { historyLazy } from '../src/components/history-chunk';
import type { RemoteChange } from '@roadmap/health-core/record-host';
import { getShownErase } from '../src/lib/roadmap-data';
import { REMOTE_CHANGED_EVENT } from '../src/storage/roadmap-store';
import { useModalDialog } from '../src/lib/use-dialog';

const historyPanel = historyLazy('HistoryPanel');

export function HistoryLightboxHost() {
  // Open, with its metric and the link that opened it (US-14 AC15), or closed.
  const [open, setOpen] = useState<{ metric: string | null; opener: HTMLElement | null } | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ metric?: string | null; opener?: HTMLElement | null }>).detail;
      setOpen({ metric: detail?.metric ?? null, opener: detail?.opener ?? null });
    };
    const onRemoteChange = (event: Event) => {
      const erase = (event as CustomEvent<RemoteChange>).detail?.erase;
      if (erase && erase !== getShownErase()) setOpen(null);
    };
    window.addEventListener('hr:open-history', onOpen);
    window.addEventListener(REMOTE_CHANGED_EVENT, onRemoteChange);
    return () => {
      window.removeEventListener('hr:open-history', onOpen);
      window.removeEventListener(REMOTE_CHANGED_EVENT, onRemoteChange);
    };
  }, []);

  if (!open) return null;
  return <HistoryDialog metric={open.metric} opener={open.opener} onClose={() => setOpen(null)} />;
}

function HistoryDialog({ metric, opener, onClose }: { metric: string | null; opener: HTMLElement | null; onClose: () => void }) {
  const dialogRef = useModalDialog(opener);
  // Taken once per opening: a history that failed to load asks again on the next (US-62 AC53).
  const [HistoryPanel] = useState(historyPanel);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  return createPortal(
    <dialog
      className="hr-modal hr-modal--wide"
      data-clarity-mask="true"
      aria-label="Your health history"
      ref={dialogRef}
      onCancel={(e) => { e.preventDefault(); onCloseRef.current(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onCloseRef.current(); }}
    >
      <div className="hr-modal-inner">
        <button className="hr-modal-close" aria-label="Close" onClick={onClose}>×</button>
        <ErrorBoundary>
          <Suspense fallback={<p style={{ padding: 24 }}>Loading your history…</p>}>
            <HistoryPanel initialMetric={metric ?? undefined} />
          </Suspense>
        </ErrorBoundary>
      </div>
    </dialog>,
    document.body,
  );
}
