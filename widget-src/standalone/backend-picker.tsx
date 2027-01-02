/**
 * "Where do you want to keep your health record?" lightbox — the one surface for choosing
 * or switching the storage backend (Brad's design call, 2026-06-10):
 *  - Neutral ordering, NO "recommended" badge (no pushing): Google Drive,
 *    Dropbox, then Advanced: GitHub, self-host. "This browser only" last as the
 *    explicit no-wall escape hatch.
 *  - Switching while connected copies the current cloud's data down to this
 *    device first and drops the old connection's tokens (prepareSwitch in
 *    connect.ts), then the new connect lifts the data up — never stranded,
 *    nothing left behind. A cloud that cannot be read stops the switch.
 *  - Opened only via openBackendPicker() (src/lib/storage-notice.tsx); the
 *    listener lives in SyncControl.
 *  - Native <dialog>/showModal(): real focus trap + Escape + top-layer for
 *    free (converted pre-Phase-5, before the modal auto-opens on the website).
 */
import { SHOPIFY_SURFACE } from '../src/lib/build-flags';
import { NEWSLETTER_SHOWN_KEY } from '../src/lib/browser-keys';
import { tabStorage } from '../src/lib/storage';
import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GitHubAdapter, WebDavAdapter } from '../src/storage';
import { adapterFor, finishFormConnect, forgetBackend, logOff, prepareSwitch, type Backend } from './connect';
import { dispatch, getSwitchFlow, runMove, useSwitchFlow } from './switch-flow';
import { stepOf, type MoveStep } from '@roadmap/health-core/switch-flow';
import { PROVIDERS, recordStays, yours } from './providers';
import { useLogOffCheck } from './log-off-check';
import { trackProductEvent } from '../src/lib/server-api';
import { getChatGate } from '../src/lib/chat-api'; // byok-chat on Pages; null on Shopify
import { useModalDialog } from '../src/lib/use-dialog';
import { PICKER_TITLE, PLAN_STORAGE_NOTICE } from '../src/lib/storage-notice';

/* Minimal brand marks (Brad OK'd logos). Inline so no asset fetches. */
const LOGOS: Record<string, React.ReactNode> = {
  'google-drive': (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#0066DA" d="M8.16 1.5 0 15.6l3.84 6.9 8.16-14.1z" />
      <path fill="#00AC47" d="M15.84 1.5H8.16l8.16 14.1h7.68z" />
      <path fill="#FFBA00" d="M3.84 22.5h16.32L24 15.6H7.68z" />
    </svg>
  ),
  dropbox: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#0061FF"
        d="M6 1.8 0 5.6l6 3.8 6-3.8zm12 0-6 3.8 6 3.8 6-3.8zM0 13.2l6 3.8 6-3.8-6-3.8zm18-3.8-6 3.8 6 3.8 6-3.8zM6 18.3l6 3.9 6-3.9-6-3.8z"
      />
    </svg>
  ),
  github: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#181717"
        d="M12 .3a12 12 0 0 0-3.8 23.38c.6.12.83-.26.83-.57L9 21.07c-3.34.72-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.08-.74.09-.73.09-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.8 1.3 3.49 1 .1-.78.42-1.31.76-1.61-2.66-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.11-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 3.29-1.23 3.29-1.23.65 1.66.24 2.88.12 3.18.77.84 1.23 1.91 1.23 3.22 0 4.61-2.81 5.62-5.49 5.92.43.37.81 1.1.81 2.22l-.01 3.29c0 .31.21.7.83.57A12 12 0 0 0 12 .3" />
    </svg>
  ),
  'self-host': (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="3" width="20" height="8" rx="2" fill="none" stroke="#5a6b73" strokeWidth="2" />
      <rect x="2" y="13" width="20" height="8" rx="2" fill="none" stroke="#5a6b73" strokeWidth="2" />
      <circle cx="6.5" cy="7" r="1.4" fill="#5a6b73" />
      <circle cx="6.5" cy="17" r="1.4" fill="#5a6b73" />
    </svg>
  ),
  local: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="4" width="18" height="12" rx="2" fill="none" stroke="#5a6b73" strokeWidth="2" />
      <path d="M9 20h6M12 16v4" stroke="#5a6b73" strokeWidth="2" strokeLinecap="round" />
    </svg>
  ),
};

interface Option {
  id: Backend;
  name: string;
  blurb: string;
  /** A quieter second line under the blurb. */
  note?: string;
  /** What to do on the provider's own screen, said before the user goes there (US-09 AC21). */
  hint?: string;
  advanced?: boolean;
  local?: boolean;
}

// The self-hosted build enrols nobody at sign-in, so it never joins anyone to the newsletter.
export const emailNote = (provider: 'Google' | 'Dropbox', shopify = SHOPIFY_SURFACE) => `${provider} also shares your email address. ${shopify
  ? 'We use it for check-up reminders and the MicroVitamin newsletter (Dr Brad’s supplement company). Unsubscribe anytime.'
  : 'We use it only to remind you when a check-up or blood test is due.'}`;

const OPTIONS: Option[] = [
  {
    id: 'google-drive',
    name: 'Google Drive',
    blurb: 'One file in your own Google Drive, in a private "Health Plan by Dr Brad" folder.',
    note: emailNote('Google'),
    hint: "On Google's screen, tick the Google Drive box. Without it we cannot save your file.",
  },
  {
    id: 'dropbox',
    name: 'Dropbox',
    blurb: 'One file in your own Dropbox, in a private "Health Plan by Dr Brad" folder.',
    note: emailNote('Dropbox'),
  },
  {
    id: 'github',
    name: 'GitHub',
    blurb: 'A private GitHub repository you own. Every change is kept in its history.',
    advanced: true,
  },
  {
    id: 'self-host',
    name: 'Your own server',
    blurb: 'Any WebDAV server you run, such as Nextcloud or ownCloud.',
    advanced: true,
  },
  {
    id: 'local',
    name: 'This browser only',
    blurb: 'No account needed. Your record stays in this browser. Clear your browsing data and it is gone.',
    local: true,
  },
];

/** US-09 AC30: what a guest who tapped "Sign in" expects to hear first. A
 *  connected or reconnecting record is not "in this browser", so guests only. */
export const PICKER_GUEST_LEAD =
  'Saved your record to Dropbox, Google Drive or GitHub before? Open it here. If not, it is in this browser, and you can choose a home for it now. Safari can clear it after a week without a visit.';

/** "Log off this device?", its Back and its button: the picker's step, and the crash screen's (US-11 AC14).
 *  Each caller runs the move (one at a time, AC45) and says when it is its own (`busy`). */
export function LogOffConfirm({ current, busy, disabled, crashed = false, onBack, onStay = onBack, onLogOff }: {
  current: Exclude<Backend, 'local'>; busy: boolean; disabled: boolean; crashed?: boolean; onBack: () => void; onStay?: () => void; onLogOff: () => void;
}) {
  const { check, press, confirm } = useLogOffCheck(crashed, onLogOff);
  const questionId = useId();
  const cloud = yours(current);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []); // the button that opened this step is gone, or behind the dialog
  return (
    <>
      <button className="hr-modal-back" onClick={onBack}>← Back</button>
      <h2 ref={title} tabIndex={-1} data-initial-focus>Log off this device?</h2>
      <p className="hr-modal-sub">
        This disconnects {PROVIDERS[current].label} and clears your health data from this browser.
        {/* Pages only, while a key is saved: log-off removes it (US-09 AC68). */}
        {getChatGate()?.needsKey === false && ' This browser will also forget your Anthropic key; you will need to paste it again.'}
      </p>
      <div role="status">{check.kind === 'checking' && <p className="hr-modal-sub">Checking that your changes are saved…</p>}</div>
      {check.kind !== 'asking' ? (
        <div className="hr-sync-form">
          <button className="hr-sync-btn" disabled={disabled} aria-disabled={check.kind === 'checking'} onClick={press}>
            {busy ? 'Logging off…' : 'Log off'}
          </button>
        </div>
      ) : (
        <>
          <div id={questionId}>
            {check.erase && <p className="hr-modal-sub">We couldn't confirm that your erase reached {cloud}. If you log off now, your old record may still be there.</p>}
            {check.changes && <p className="hr-modal-sub">We couldn't confirm that {cloud} has all your changes. If you log off now, any changes held only in this browser will be removed.</p>}
            {check.unfinished && <p className="hr-modal-sub">Something you typed or uploaded hasn't been saved. If you log off now, it may be lost.</p>}
          </div>
          <div className="hr-sync-form">
            <button className="hr-sync-btn" autoFocus aria-describedby={questionId} onClick={onStay}>Stay</button>
          </div>
          <div className="hr-modal-logoff">
            <button type="button" className="hr-sync-link" disabled={disabled} onClick={confirm}>Log off anyway</button>
          </div>
        </>
      )}
    </>
  );
}

/** A connect box is named by the words its placeholder shows, so a filled box still says what it holds (US-09 AC1b). */
const named = (text: string) => ({ placeholder: text, 'aria-label': text });

export function BackendPickerModal({ opener = null, current, unreachable = false, logOffFirst = false, onClose }: {
  /** The control that opened it, given the focus back on close; null when none (US-14 AC15). */
  opener?: HTMLElement | null;
  current: Backend;
  /** `current` could not be read this session (US-09 AC13): it is still the
   *  record's home, but never shown as connected. */
  unreachable?: boolean;
  /** Opened by the panel's own "Log off this device" (US-09 AC89a): at that step, and its Back closes. A running move's step wins. */
  logOffFirst?: boolean;
  onClose: () => void;
}) {
  // One move at a time, for the page's life (US-09 AC45): a picker reopened
  // while one runs opens at its step, with that step's busy label. Opening it
  // first ends a move whose page did not leave. It runs here, not in a layout
  // effect, so the first frame is never the locked picker: the store reaches
  // this hook only through its passive-effect subscription, and a forcing
  // setStep bails out when the step stays 'list'. A second 'reopened' changes
  // nothing, and this picker is the store's only subscriber.
  const [step, setStep] = useState<MoveStep>(() => {
    dispatch({ type: 'reopened' });
    return stepOf(getSwitchFlow()) ?? (logOffFirst ? 'log-off' : 'list');
  });
  const [first] = useState(step);
  const flow = useSwitchFlow();
  const busy = flow.kind !== 'idle';
  const error = flow.kind === 'idle' ? flow.error : null;
  const [gh, setGh] = useState({ token: '', owner: '', repo: '' });
  const [wd, setWd] = useState({ url: '', username: '', password: '' });
  const dialogRef = useModalDialog(opener);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const choose = (id: Backend): void => {
    if (id === current) {
      onClose();
      return;
    }
    if (id === 'github' || id === 'self-host') {
      dispatch({ type: 'clearError' });
      setStep(id);
      return;
    }
    void runMove({ type: 'start', to: id, step: 'list' }, async ({ gen, navigating }) => {
      await prepareSwitch(current);
      if (id === 'local') {
        forgetBackend();
        location.reload();
        return;
      }
      trackProductEvent('cloud_connect_started', { provider: id });
      // Full-page OAuth redirect — never resolves; completes in resolve-backend.ts on return.
      if (SHOPIFY_SURFACE) tabStorage.set(NEWSLETTER_SHOWN_KEY, id);
      navigating();
      await adapterFor(id, gen)!.connect(); // its return is kept only under the move's log-off id
    });
  };

  const submitForm = (id: 'github' | 'self-host'): void => {
    void runMove({ type: 'start', to: id, step: id }, async ({ gen }) => {
      await prepareSwitch(current);
      trackProductEvent('cloud_connect_started', { provider: PROVIDERS[id].event });
      const adapter =
        id === 'github'
          ? new GitHubAdapter({ token: gh.token.trim(), owner: gh.owner.trim(), repo: gh.repo.trim() }, gen)
          : new WebDavAdapter({ url: wd.url.trim(), username: wd.username.trim(), password: wd.password }, gen);
      await finishFormConnect(adapter, id, gen); // validates → migrates → reloads
    });
  };

  // Portal to <body>: the widget's panels sit inside transformed ancestors,
  // which re-anchor position:fixed to themselves — the modal would render
  // mid-page and scroll with it. Escaping to body keeps it viewport-centered.
  return createPortal(
    <dialog
      className="hr-modal" data-clarity-mask="true"
      aria-label={PICKER_TITLE}
      ref={dialogRef}
      onCancel={(e) => { e.preventDefault(); onCloseRef.current(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onCloseRef.current(); }}
    >
      {/* Padding lives on the inner div so a ::backdrop click (which targets
          the dialog element itself) is distinguishable from a content click. */}
      <div className="hr-modal-inner">
        <button className="hr-modal-close" aria-label="Close" onClick={onClose}>×</button>

        {step === 'list' && (
          <>
            <h2 tabIndex={-1} data-initial-focus>{PICKER_TITLE}</h2>
            {current === 'local' && <p className="hr-modal-sub">{PICKER_GUEST_LEAD}</p>}
            <p className="hr-modal-sub">{PLAN_STORAGE_NOTICE}</p>
            {current !== 'local' && <p className="hr-modal-sub">{recordStays(current)}</p>}
            {/* The Drive reconnect is a move too (AC45): its moves wait, and Stop ends it with no
                error until its popup answer is saved; from then it runs to its reload. */}
            {(flow.kind === 'reconnecting' || flow.kind === 'reconnected') && (
              <div className="hr-modal-logoff">
                <p className="hr-modal-sub" role="status">Reconnecting Google Drive…</p>
                {flow.kind === 'reconnecting' && <button type="button" className="hr-sync-link" onClick={() => dispatch({ type: 'cancel', run: flow.run })}>Stop reconnecting</button>}
              </div>
            )}
            {OPTIONS.map((o, i) => (
              <React.Fragment key={o.id}>
                {o.advanced && !OPTIONS[i - 1]?.advanced && <div className="hr-opt-divider">Advanced</div>}
                <button
                  className={`hr-opt${o.local ? ' hr-opt-local' : ''}`}
                  disabled={busy}
                  onClick={() => choose(o.id)}
                >
                  <span className="hr-opt-logo">{LOGOS[o.id]}</span>
                  <span className="hr-opt-text">
                    <span className="hr-opt-name">
                      {o.name}
                      {current === o.id && !unreachable && (
                        <span className="hr-opt-connected">✓ {o.local ? 'Current' : 'Connected'}</span>
                      )}
                    </span>
                    <span className="hr-opt-blurb">{o.blurb}</span>
                    {o.note && <span className="hr-opt-note">{o.note}</span>}
                    {o.hint && current !== o.id && <span className="hr-opt-hint">{o.hint}</span>}
                  </span>
                </button>
              </React.Fragment>
            ))}
            {current !== 'local' && (
              <div className="hr-modal-logoff">
                <button type="button" className="hr-sync-link" disabled={busy} onClick={() => { dispatch({ type: 'clearError' }); setStep('log-off'); }}>
                  Log off this device
                </button>
              </div>
            )}
          </>
        )}

        {step === 'log-off' && current !== 'local' && (
          <LogOffConfirm current={current} busy={busy} disabled={busy} onBack={logOffFirst && first === 'log-off' ? onClose : () => setStep('list')} onStay={onClose} onLogOff={() => void runMove({ type: 'logOff' }, () => logOff(current))} />
        )}

        {step === 'github' && (
          <>
            <button className="hr-modal-back" onClick={() => setStep('list')}>← Back</button>
            <h2>Connect GitHub</h2>
            <p className="hr-modal-sub">
              Create a private repository, then a fine-grained token scoped to just that repository
              (Contents: read &amp; write).
            </p>
            <div className="hr-sync-form">
              <input type="password" {...named('Fine-grained token (one repo, Contents read+write)')} value={gh.token} onChange={(e) => setGh({ ...gh, token: e.target.value })} />
              <input {...named('Owner (your GitHub user or org)')} value={gh.owner} onChange={(e) => setGh({ ...gh, owner: e.target.value })} />
              <input {...named('Repository name')} value={gh.repo} onChange={(e) => setGh({ ...gh, repo: e.target.value })} />
              <button className="hr-sync-btn" disabled={busy || !gh.token || !gh.owner || !gh.repo} onClick={() => submitForm('github')}>
                {busy ? 'Connecting…' : 'Connect GitHub'}
              </button>
            </div>
          </>
        )}

        {step === 'self-host' && (
          <>
            <button className="hr-modal-back" onClick={() => setStep('list')}>← Back</button>
            <h2>Connect your own server</h2>
            <p className="hr-modal-sub">Point at any WebDAV folder you control. Needs CORS enabled for this site, allowing the Authorization, Content-Type, Depth, If-Match and If-None-Match headers and exposing ETag.</p>
            <div className="hr-sync-form">
              <input {...named('WebDAV folder URL (https://…)')} value={wd.url} onChange={(e) => setWd({ ...wd, url: e.target.value })} />
              <input {...named('Username')} value={wd.username} onChange={(e) => setWd({ ...wd, username: e.target.value })} />
              <input type="password" {...named('Password / app password')} value={wd.password} onChange={(e) => setWd({ ...wd, password: e.target.value })} />
              <button className="hr-sync-btn" disabled={busy || !wd.url || !wd.username} onClick={() => submitForm('self-host')}>
                {busy ? 'Connecting…' : 'Connect'}
              </button>
            </div>
          </>
        )}

        {error && <span className="hr-sync-error" role="alert">{error}</span>}
      </div>
    </dialog>,
    document.body,
  );
}
