/**
 * Google Identity Services, loaded only when Drive's popup fallback runs
 * (US-09 AC30). Moved out of drive.ts unchanged (lead A3 step 2).
 */
import { StorageError } from '@roadmap/health-core/adapter';

// --- GIS (Google Identity Services) popup fallback ---------------------------

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  /** The scopes the user actually approved, space-delimited. */
  scope?: string;
  error?: string;
}
interface TokenClient {
  requestAccessToken: (overrides?: { prompt?: string }) => void;
}
type Gis = {
  accounts: {
    oauth2: {
      initTokenClient: (cfg: {
        client_id: string;
        scope: string;
        callback: (r: TokenResponse) => void;
        error_callback?: (e: unknown) => void;
      }) => TokenClient;
    };
  };
};
export function gis(): Gis | undefined {
  return (window as unknown as { google?: Gis }).google;
}

/** True once the GIS script has loaded, so a popup can open inside the click. */
export function gisReady(): boolean {
  return !!gis()?.accounts?.oauth2;
}

export const GIS_FAILED = 'Google sign-in did not load. Check your connection, then tap again.';

type GisState =
  | { kind: 'idle' }
  | { kind: 'loading'; pending: Promise<void>; tapped: boolean }
  | { kind: 'ready' }
  | { kind: 'failed'; tapped: boolean };
type GisEvent = { type: 'start'; pending: Promise<void> } | { type: 'tap' } | { type: 'ready' } | { type: 'fail' };

export function gisTransition(state: GisState, event: GisEvent): GisState {
  switch (event.type) {
    case 'start': return { kind: 'loading', pending: event.pending, tapped: false };
    case 'tap': return state.kind === 'loading' ? { ...state, tapped: true } : state;
    case 'ready': return { kind: 'ready' };
    case 'fail': return state.kind === 'loading' ? { kind: 'failed', tapped: state.tapped } : state;
  }
}

// US-09 AC79: the bar and panel share one request and its deadline.
let state: GisState = { kind: 'idle' };
const listeners = new Set<() => void>();
export const currentGis = () => state;
export function subscribeGis(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function publish(event: GisEvent) {
  state = gisTransition(state, event);
  listeners.forEach(listener => listener());
}

/** US-09 AC30: only the click can open the popup. */
export function preloadGis(tapped = false): void {
  loadGis().catch(() => undefined);
  if (tapped) publish({ type: 'tap' });
}

export function loadGis(): Promise<void> {
  if (state.kind === 'loading') return state.pending;
  if (gisReady()) {
    publish({ type: 'ready' });
    return Promise.resolve();
  }
  const existing = document.querySelector<HTMLScriptElement>('script[src*="gsi/client"]');
  const script = existing ?? document.createElement('script');
  const pending = new Promise<void>((resolve, reject) => {
    const startedAt = Date.now();
    const poll = setInterval(() => {
      if (gisReady()) ready();
      else if (Date.now() - startedAt >= 10_000) fail();
    }, 50);
    function stop() {
      clearInterval(poll);
      script.removeEventListener('error', fail);
    }
    // A timed-out script can still finish after removal.
    script.addEventListener('load', () => {
      if (gisReady() && state.kind === 'failed') publish({ type: 'ready' });
    }, { once: true });
    function ready() {
      stop();
      publish({ type: 'ready' });
      resolve();
    }
    function fail() {
      stop();
      script.remove(); // US-09 AC30a: the next tap fetches a fresh script.
      publish({ type: 'fail' });
      reject(new StorageError(GIS_FAILED, undefined, undefined, undefined, undefined, 'no-answer'));
    }
    script.addEventListener('error', fail);
  });
  publish({ type: 'start', pending });
  if (!existing) {
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    document.head.appendChild(script);
  }
  return pending;
}
