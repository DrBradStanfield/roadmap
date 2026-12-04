/**
 * The page's one upload-code load (lib/upload-load.ts; US-12 AC34). An upload control's pointer, focus or touch
 * starts the load (`UPLOAD_INTENT`), so a press seldom waits. A press opens the window's frame at once (UploadShell);
 * the window takes its place when the code lands. The state is the page's, not a component's, so a remount (an
 * erase) never loads twice or asks again for a URL that failed; leaving the page closes the frame.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { transition, type UploadLoad, type UploadLoadEvent } from './upload-load';
import { importUpload, type UploadCode } from '../upload-import';
import { Sentry } from './sentry';
import { recordFailure } from './error-diagnostics';
import { trackProductEvent } from './server-api';

type Opener = HTMLElement | null;
type Load = UploadLoad<UploadCode, Opener>;

let load: Load = { kind: 'idle' };
const listeners = new Set<() => void>();
let openWindow: (opener: Opener) => void = () => {};

/** The upload's code or its PDF reader would not load (US-12 AC5, AC33): reported as a failed upload always was. */
export function reportUploadLoadFailure(err: unknown): void {
  console.error('Upload processing failed:', 'unknown');
  Sentry.captureException(recordFailure(err, 'Upload processing failed'), { tags: { feature: 'upload', uploadErrorCode: 'unknown' } });
  trackProductEvent('upload_extract_failed');
}

export function sendUploadLoad(event: UploadLoadEvent<UploadCode, Opener>): void {
  const before = load;
  const next = transition(load, event);
  load = next.state;
  if (load !== before) for (const listener of listeners) listener();
  for (const effect of next.effects) {
    if (effect.type === 'load') {
      // Only a failed import is a failed load.
      importUpload(effect.attempt).then(
        (code) => sendUploadLoad({ type: 'loaded', code }),
        (error: unknown) => sendUploadLoad({ type: 'failed', error }),
      );
    } else if (effect.type === 'open') {
      openWindow(effect.opener);
    } else {
      reportUploadLoadFailure(effect.error);
    }
  }
}

const intent = () => sendUploadLoad({ type: 'intent' });
/** Spread on every control that opens the upload window: a pointer, focus or touch on it starts the load. */
export const UPLOAD_INTENT = { onPointerEnter: intent, onFocus: intent, onTouchStart: intent };

/** A press on an upload control: the window at once once loaded, else its frame until the code lands. */
export const pressUpload = (opener: Opener) => sendUploadLoad({ type: 'press', opener });

/** The frame's Cancel, Escape or ×: it closes; the load carries on. */
export const closeUploadShell = () => sendUploadLoad({ type: 'close' });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** The page's load, for HealthTool; `open` shows the window from a press that landed. Leaving the page closes the
 *  frame and forgets the press, so a later mount never draws one for a control gone with it, and a late failure
 *  reports nothing. */
export function useUploadLoad(open: (opener: Opener) => void): Load {
  useEffect(() => {
    openWindow = open;
    return () => {
      openWindow = () => {};
      sendUploadLoad({ type: 'leave' });
    };
  }, [open]);
  return useSyncExternalStore(subscribe, () => load);
}
