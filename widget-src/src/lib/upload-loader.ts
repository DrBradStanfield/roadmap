// The load belongs to the page so a remount after erase never loads twice
// or asks again for a URL that failed.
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
// Spread on every control that opens the upload window.
export const UPLOAD_INTENT = { onPointerEnter: intent, onFocus: intent, onTouchStart: intent };

export const pressUpload = (opener: Opener) => sendUploadLoad({ type: 'press', opener });

// Closing the frame leaves the load running.
export const closeUploadShell = () => sendUploadLoad({ type: 'close' });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

// Leaving the page forgets the press so a later mount never opens a stale frame.
// A late failure reports nothing.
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

export function useUploadCode() {
  const state = useSyncExternalStore(subscribe, () => load);
  return state.kind === 'ready' ? state.code : null;
}
