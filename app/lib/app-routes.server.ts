// Extra exports on route modules would pull server code into the client build.
import type { LabImportRequest } from '../../packages/health-core/src/validation';
import { action as webChatAction } from '../routes/api.chat';
import { attestConfig, AttestError, challengeValid, newChallenge, validKeyId, verifyAttestation } from './app-attest.server';
import { appGate, appLimits, appRoutesOff, readUpTo, supabaseKeyStore, type KeyStore } from './app-gate.server';
import { SMALL_BODY_CAP } from './capped-body.server';
import { captureAllowListedWarning } from './sentry-allow-listed.server';
import { extractOneFileResult, parseLabRequest, type LabOutcome } from './lab-extract-one.server';
import { labReadPlaces, readLabBody, type LabRoute, type ReadPlaces } from './lab-read-places.server';
import { BODY_TOO_LARGE, parseSimpleRequestJson } from './local-first-route.server';
import { clientKey } from './ip-key.server';
import { chatDocs } from './chat-system-prompt.server';

export const APP_CHAT_BODY_CAP = 2 * 1024 * 1024;

const json = (status: number, body: object) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
export const unavailable = () => json(503, { success: false, error: 'This is not available right now. Please try again later.', reason: 'unavailable' });
export const postOnly = () => json(405, { success: false, error: 'POST only' });

export function appChallenge(request: Request): Response {
  if (request.method !== 'POST') return postOnly();
  if (appRoutesOff() || !attestConfig()) return unavailable();
  return json(200, { challenge: newChallenge() });
}

const registerRefused = (status: number, reason: string) => {
  console.log(JSON.stringify({ evt: 'app_gate_refused', kind: 'register', reason }));
  return json(status, { success: false, error: 'Registration refused', reason });
};

export async function appRegister(request: Request, store: KeyStore = supabaseKeyStore): Promise<Response> {
  if (request.method !== 'POST') return postOnly();
  const config = attestConfig();
  if (appRoutesOff() || !config) return unavailable();
  const ip = clientKey(request, 'fly');
  const attempt = appLimits.register.reserve(ip, 1);
  if (!attempt) return registerRefused(429, 'limit');

  const body = await parseSimpleRequestJson(request, SMALL_BODY_CAP) as { keyId?: unknown; attestation?: unknown; challenge?: unknown } | typeof BODY_TOO_LARGE | null;
  if (body === BODY_TOO_LARGE) return registerRefused(413, 'too_large');
  if (!body || typeof body !== 'object') return registerRefused(400, 'bad_request');
  // Check and spend with no await between (prevents replay) and before field checks (malformed attempts spend it).
  if (!challengeValid(body.challenge) || !appLimits.challenges.take(body.challenge, 1)) return registerRefused(401, 'bad_challenge');
  if (!validKeyId(body.keyId) || typeof body.attestation !== 'string') return registerRefused(400, 'bad_request');

  let key;
  try {
    key = verifyAttestation({ keyId: body.keyId, attestation: Buffer.from(body.attestation, 'base64'), challenge: body.challenge, config });
  } catch (error) {
    return registerRefused(401, error instanceof AttestError ? error.reason : 'bad_attestation');
  }
  // Reserve success before insert. Refund the attempt on success so only failures spend the attempt cap.
  const success = appLimits.registered.reserve(ip, 1);
  if (!success) return registerRefused(429, 'limit');
  let inserted;
  try {
    inserted = await store.insert(key);
  } catch {
    // An outage is not a failed attempt. Refund both units.
    success();
    attempt();
    return registerRefused(503, 'store_unavailable');
  }
  if (inserted === 'exists') { success(); return registerRefused(409, 'key_exists'); }
  attempt();
  return json(200, { success: true });
}

export async function appChat(request: Request, store?: KeyStore): Promise<Response> {
  // Refuse before the gate so unavailable chat spends no key read or rate-limit unit.
  if (appRoutesOff() || chatDocs().kind === 'missing' || process.env.CHAT_ENABLED === 'false') return unavailable();
  const gate = await appGate(request, { kind: 'chat', read: readUpTo(APP_CHAT_BODY_CAP), store });
  if (gate instanceof Response) return gate;
  return attestedChat(request.url, gate.body);
}

export function attestedChat(url: string, body: Buffer) {
  const inner = new Request(url, { method: 'POST', body: new Uint8Array(body), headers: { 'Content-Type': 'application/json' } });
  // Only the server-built context may signal that the app gate passed.
  const context = { [Symbol.for('roadmap.us52.app-attested')]: true };
  return webChatAction({ request: inner, params: {}, context } as unknown as Parameters<typeof webChatAction>[0]);
}

export async function appLabImport(request: Request, store?: KeyStore, places?: ReadPlaces): Promise<Response> {
  const gate = await labGate(request, 'lab-import', store, places);
  if (gate instanceof Response) return gate;
  try {
    return await labRead(gate);
  } finally {
    gate.release();
  }
}

// The counter is spent. The read holds its place until the caller calls release.
// Keep only the parsed request, never the raw body or its text.
export interface AcceptedLab { data: LabImportRequest; start: number; release: () => void }

export async function labGate(request: Request, route: LabRoute, store?: KeyStore, places: ReadPlaces = labReadPlaces): Promise<Response | AcceptedLab> {
  if (appRoutesOff()) return unavailable();
  // Include the gate's upload read in the reported duration.
  const start = Date.now();
  // The gate needs the marker after verification, before charging the signed read.
  let parsed: LabImportRequest | null | undefined;
  function parse(body: Buffer) {
    if (parsed === undefined) parsed = parseLabRequest(body);
    return parsed;
  }
  const gate = await appGate(request, { kind: 'lab', store, read: (req, ip) => readLabBody(req, ip, route, places),
    isInbox: body => parse(body)?.inbox === true });
  if (gate instanceof Response) return gate;
  const release = gate.release ?? (() => {});
  const data = parse(gate.body);
  if (!data) { release(); return json(400, { success: false, error: 'Invalid request' }); }
  return { data, start, release };
}

export async function labRead({ data, start }: AcceptedLab): Promise<Response> {
  let retried = false;
  const { response, outcome } = await extractOneFileResult(data, undefined, { timeoutMs: 90_000, oneDeadline: true, onRetry: () => { retried = true; } });
  reportSlowImport(outcome, Date.now() - start, retried);
  return response;
}

// Send only four fixed tags, without request headers (key, upload size) or scope data.
// A separate trace prevents linking by trace ID. Timestamps can still line up.
function reportSlowImport(result: LabOutcome, ms: number, retried: boolean): void {
  try {
    if (result !== 'timeout' && ms <= 60_000) return;
    const outcome = result === 'timeout' ? 'timeout' : result === 'success' ? 'slow-success' : 'slow-failure';
    const duration = ms <= 60_000 ? '0-60' : ms < 75_000 ? '60-75' : ms < 90_000 ? '75-90' : '90+';
    const tags = { feature: 'app-lab-import', outcome, duration, retry: retried ? 'yes' : 'no' };
    captureAllowListedWarning('App lab import slow', ['app-lab-import', outcome], { tags });
  } catch {
    // Telemetry must never change the phone's answer.
  }
}
