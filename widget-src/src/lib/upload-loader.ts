/**
 * The page's one upload-code load (lib/upload-load.ts; US-12 AC34). An upload control's pointer, focus or touch
 * starts the load (`UPLOAD_INTENT`), so a press seldom waits; a press that waits shows its control busy and opens
 * the window when the code lands, if the focus stayed and Escape was not pressed. The state is the page's, not a
 * component's, so a remount (an erase) never loads twice or asks again for a URL that failed.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { transition, type UploadLoad, type UploadLoadEvent } from './upload-load';
import { importUpload, type UploadCode } from '../upload-import';
import { Sentry } from './sentry';
import { recordFailure } from './error-diagnostics';
import { trackProductEvent } from './server-api';

type Focus = Element | null;
type Load = UploadLoad<UploadCode, Focus>;

let load: Load = { kind: 'idle' };
const listeners = new Set<() => void>();
let openWindow: (opener: HTMLElement | null) => void = () => {};

/** The upload's code or its PDF reader would not load (US-12 AC5, AC33): reported as a failed upload always was. */
export function reportUploadLoadFailure(err: unknown): void {
  console.error('Upload processing failed:', 'unknown');
  Sentry.captureException(recordFailure(err, 'Upload processing failed'), { tags: { feature: 'upload', uploadErrorCode: 'unknown' } });
  trackProductEvent('upload_extract_failed');
}

const waiting = (s: Load) => (s.kind === 'loading' ? s.press?.opener ?? null : null);

export function sendUploadLoad(event: UploadLoadEvent<UploadCode, Focus>): void {
  const before = load;
  const next = transition(load, event);
  load = next.state;
  // A press waiting for the code shows its control busy, as the chat's bubble does.
  const was = waiting(before), now = waiting(load);
  if (was !== now) {
    was?.removeAttribute('aria-busy');
    now?.setAttribute('aria-busy', 'true');
  }
  if (load !== before) for (const listener of listeners) listener();
  for (const effect of next.effects) {
    if (effect.type === 'load') {
      // Only a failed import is a failed load.
      importUpload(effect.attempt).then(
        (code) => sendUploadLoad({ type: 'loaded', code, focus: document.activeElement }),
        (error: unknown) => sendUploadLoad({ type: 'failed', error }),
      );
    } else if (effect.type === 'open') {
      openWindow(effect.opener instanceof HTMLElement ? effect.opener : null);
    } else {
      reportUploadLoadFailure(effect.error);
    }
  }
}

const intent = () => sendUploadLoad({ type: 'intent' });
/** Spread on every control that opens the upload window: a pointer, focus or touch on it starts the load. */
export const UPLOAD_INTENT = { onPointerEnter: intent, onFocus: intent, onTouchStart: intent };

/** A press on an upload control: opens the window at once once loaded, else when the code lands. */
export function pressUpload(opener: HTMLElement | null): void {
  sendUploadLoad({ type: 'press', opener, focus: document.activeElement });
}

/** The failure's notice closed (UploadLoadFailed). */
export const dismissUploadFailure = () => sendUploadLoad({ type: 'dismiss' });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** The page's load, for HealthTool; `open` shows the window from a press that landed. */
export function useUploadLoad(open: (opener: HTMLElement | null) => void): Load {
  useEffect(() => {
    openWindow = open;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') sendUploadLoad({ type: 'cancel' }); };
    document.addEventListener('keydown', onKey);
    return () => {
      openWindow = () => {};
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return useSyncExternalStore(subscribe, () => load);
}
