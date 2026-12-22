import { BACKEND_KEY, healthWritesAllowed, logOffId, safeGetItem, type LogOffId } from '../lib/storage';
import type { TokenProvider } from './token-flight';

export type SignInProvider = TokenProvider | 'github' | 'self-host';

// Only Drive and Dropbox can end a sign-in mid-session.
// A GitHub or self-host failure at load counts as `unreachable`. Reload to retry.
export type SignIn =
  | { kind: 'none' }
  | { kind: 'signedIn'; provider: SignInProvider }
  // The provider refused the grant. Recovery needs a saved sign-in and a reload or redirect.
  | { kind: 'signedOut'; provider: TokenProvider }
  // The remembered cloud did not answer at load. The page runs on the browser copy.
  | { kind: 'unreachable'; provider: SignInProvider }
  // Either answer to “Use this browser only” returns to the lost state.
  | { kind: 'confirmingExit'; lost: LostSignIn; question: ExitQuestion };

/** 'empty': no local record copy. 'stale': local copy exists, cloud was never read into it. */
export type ExitQuestion = 'empty' | 'stale';

export type LostSignIn = Extract<SignIn, { kind: 'signedOut' | 'unreachable' }>;

export type SignInEvent =
  | { type: 'booted'; state: SignIn }
  | { type: 'ended'; provider: TokenProvider }
  | { type: 'exitAsked'; question: ExitQuestion }
  | { type: 'exitAnswered' }
  // The home this browser now stores after a hand-off.
  | { type: 'reread'; stored: string | null };

export function transition(state: SignIn, event: SignInEvent): SignIn {
  if (event.type === 'booted') return state.kind === 'none' ? event.state : state;
  if (event.type === 'reread') {
    const lost = lostSignIn(state);
    return lost && lost.provider !== event.stored ? { kind: 'none' } : state;
  }
  // Ask again if the local copy changes while the question is open.
  if (event.type === 'exitAsked') {
    const lost = lostSignIn(state);
    return lost ? { kind: 'confirmingExit', lost, question: event.question } : state;
  }
  if (event.type === 'exitAnswered') return state.kind === 'confirmingExit' ? state.lost : state;
  return state.kind === 'signedIn' && state.provider === event.provider ? { kind: 'signedOut', provider: event.provider } : state;
}

let signIn: SignIn = { kind: 'none' };
const listeners = new Set<() => void>();

function dispatch(event: SignInEvent): void {
  const next = transition(signIn, event);
  if (next === signIn) return;
  signIn = next;
  listeners.forEach((listener) => listener());
}

export function currentSignIn(): SignIn {
  return signIn;
}

export function subscribeSignIn(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Seed once per page. A late refresh must never restore a dead grant.
export function bootSignIn(state: SignIn): void {
  dispatch({ type: 'booted', state });
}

// Use the log-off id the sign-in began under. Ignore refusals after a switch or log-off.
export function signInEnded(provider: TokenProvider, gen: LogOffId): void {
  if (safeGetItem(BACKEND_KEY) === provider && logOffId() === gen && healthWritesAllowed()) dispatch({ type: 'ended', provider });
}

export function askBeforeExit(question: ExitQuestion): void {
  dispatch({ type: 'exitAsked', question });
}
export function exitAnswered(): void {
  dispatch({ type: 'exitAnswered' });
}
export function rereadStoredHome(): void {
  dispatch({ type: 'reread', stored: safeGetItem(BACKEND_KEY) });
}

// Stop refreshes and the provider watch even while confirming exit.
export function isSignedOut(provider: TokenProvider): boolean {
  const lost = lostSignIn();
  return lost?.kind === 'signedOut' && lost.provider === provider;
}

export function lostSignIn(state: SignIn = signIn): LostSignIn | undefined {
  if (state.kind === 'confirmingExit') return state.lost;
  return state.kind === 'signedOut' || state.kind === 'unreachable' ? state : undefined;
}

/** Tests only. */
export function resetSignIn(): void {
  signIn = { kind: 'none' };
}
