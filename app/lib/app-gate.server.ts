// Check the key before reading the body so a script with no key cannot make us buffer its upload.
// Fail closed if config or the key store is unavailable.
import { INBOX_LIMIT, INBOX_LIMIT_TEXT } from '../../packages/health-core/src/upload-failure';
import { readCappedBytes } from './capped-body.server';
import { clientKey, type IpKey, type PlainKey } from './ip-key.server';
import { createQuotaCounter, dailyFileCap, DAY_MS, envCap, INBOX_DAILY_LIMIT, machineFiles } from './rate-limiter';
import { supabaseAdmin } from './supabase-client.server';
import {
  assertionSignatureValid, attestConfig, AttestError, devBypassAllowed, parseAssertion,
  requestClientData, validKeyId, CHALLENGE_TTL_MS, type AttestEnvironment, type AttestedKey,
} from './app-attest.server';

export type AppUseKind = 'chat' | 'lab';

// Per UTC day.
const PER_KEY_DAILY: Record<AppUseKind, number> = { chat: 60, lab: 30 };

export type UseOutcome = 'ok' | 'stale' | 'limit' | 'unknown';

// Throw when unreachable so the gate answers 503.
export interface KeyStore {
  get(keyId: string): Promise<{ publicKey: string; environment: AttestEnvironment } | null>;
  // A replayed attestation must never reset a counter.
  insert(key: AttestedKey): Promise<'ok' | 'exists'>;
  // Advance a higher counter and count the use atomically. A cap of 0 advances only the counter and returns 'limit'.
  use(keyId: string, counter: number, kind: AppUseKind, cap: number): Promise<UseOutcome>;
}

// Service role only.
export const supabaseKeyStore: KeyStore = {
  async get(keyId) {
    if (!supabaseAdmin) throw new Error('key store not configured');
    const { data, error } = await supabaseAdmin.from('app_attest_keys')
      .select('public_key, environment').eq('key_id', keyId).maybeSingle();
    if (error) throw new Error('key store read failed');
    return data ? { publicKey: data.public_key as string, environment: data.environment as AttestEnvironment } : null;
  },
  async insert(key) {
    if (!supabaseAdmin) throw new Error('key store not configured');
    const { error } = await supabaseAdmin.from('app_attest_keys')
      .insert({ key_id: key.keyId, public_key: key.publicKeyPem, environment: key.environment, sign_count: 0 });
    if (!error) return 'ok';
    if (error.code === '23505') return 'exists';
    throw new Error('key store write failed');
  },
  async use(keyId, counter, kind, cap) {
    if (!supabaseAdmin) throw new Error('key store not configured');
    // Use an RPC returning the outcome, never `.update().select()`.
    const { data, error } = await supabaseAdmin.rpc('app_attest_use', { p_key_id: keyId, p_count: counter, p_kind: kind, p_cap: cap });
    if (error || !['ok', 'stale', 'limit', 'unknown'].includes(data as string)) throw new Error('key store use failed');
    return data as UseOutcome;
  },
};

export function appRoutesOff(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CHAT_SURFACE === 'brand';
}

export const appLimits = {
  inbox: createQuotaCounter<PlainKey>(INBOX_DAILY_LIMIT, DAY_MS, 30 * 60_000, { name: 'Inbox files per key' }),
  ip: { chat: createQuotaCounter<IpKey>(200, DAY_MS, 30 * 60_000, { name: 'app chat per IP' }), lab: createQuotaCounter<IpKey>(200, DAY_MS, 30 * 60_000, { name: 'app lab per IP' }) },
  machine: {
    chat: createQuotaCounter<PlainKey>(envCap('APP_CHAT_DAILY_CAP', process.env.APP_CHAT_DAILY_CAP, 500), DAY_MS, 30 * 60_000, { name: 'app chat per machine' }),
    // Never exceed 15% of the web's shared file cap, whatever the environment says.
    lab: createQuotaCounter<PlainKey>(Math.min(envCap('APP_LAB_DAILY_CAP', process.env.APP_LAB_DAILY_CAP, 300), Math.floor(0.15 * dailyFileCap(process.env.AI_DAILY_FILE_CAP))), DAY_MS, 30 * 60_000, { name: 'app lab per machine' }),
  },
  // Per IP before signature verification. Past the limit, no key lookup or body read.
  failures: createQuotaCounter<IpKey>(200, DAY_MS, 30 * 60_000, { name: 'app failures per IP' }),
  // Stale counters and missing keys after verification count against the key so one broken device stops only itself.
  keyFailures: createQuotaCounter<PlainKey>(20, DAY_MS, 30 * 60_000, { name: 'app failures per key' }),
  // Count attempts before verification. A success hands its attempt back.
  register: createQuotaCounter<IpKey>(10, DAY_MS, 30 * 60_000, { name: 'app registration attempts per IP' }),
  registered: createQuotaCounter<IpKey>(50, DAY_MS, 30 * 60_000, { name: 'app registrations per IP' }),
  // Each challenge is spent once per machine, success or failure. Allow a minute for clock skew.
  // At the bound the set forgets its oldest entry.
  challenges: createQuotaCounter<PlainKey>(1, CHALLENGE_TTL_MS + 60_000, 60_000, { name: 'app spent challenges' }),
  // The dev bypass has no key row.
  dev: { chat: createQuotaCounter<PlainKey>(PER_KEY_DAILY.chat, DAY_MS, 30 * 60_000, { name: 'app dev chat per key' }), lab: createQuotaCounter<PlainKey>(PER_KEY_DAILY.lab, DAY_MS, 30 * 60_000, { name: 'app dev lab per key' }) },
};

const refuse = (status: number, reason: string, error: string) =>
  Response.json({ success: false, error, reason }, { status, headers: { 'Cache-Control': 'no-store' } });

const unauthorized = (reason: string) => refuse(401, reason, 'This request was not signed by the app.');
const unavailable = () => refuse(503, 'unavailable', 'This is not available right now. Please try again later.');
function inboxLimit(kind: AppUseKind) {
  logRefusal(kind, INBOX_LIMIT);
  return Response.json({ success: false, code: INBOX_LIMIT, error: INBOX_LIMIT_TEXT },
    { status: 429, headers: { 'Cache-Control': 'no-store' } });
}
const overLimit = () => refuse(429, 'limit', 'Daily limit reached. Please try again tomorrow.');

// Log only a fixed refusal reason with the kind. No key id, IP or content.
function logRefusal(kind: AppUseKind, reason: string): void {
  console.log(JSON.stringify({ evt: 'app_gate_refused', kind, reason }));
}

export interface GateOptions {
  isInbox?: (body: Buffer) => boolean;
  kind: AppUseKind; bodyCap: number; store?: KeyStore; env?: NodeJS.ProcessEnv;
  // `full` must reserve nothing for a claimed key. Call `take` after verification, before spending the counter.
  // Capacity refusals spend nothing. The caller releases on success. The gate releases on later refusal.
  admit?: { full(keyId: string): boolean; take(keyId: string): (() => void) | null };
}

// Parse the returned bytes. The request's body is spent.
export async function appGate(request: Request, opts: GateOptions): Promise<{ body: Buffer; release?: () => void } | Response> {
  const { kind } = opts;
  const env = opts.env ?? process.env;
  const store = opts.store ?? supabaseKeyStore;
  if (request.method !== 'POST') return refuse(405, 'method', 'POST only');
  const ip = clientKey(request, 'fly');
  const path = new URL(request.url).pathname;

  const dev = request.headers.get('x-app-attest-dev');
  if (dev !== null) {
    if (!devBypassAllowed(env) || !/^[A-Za-z0-9-]{1,64}$/.test(dev)) { logRefusal(kind, 'dev_bypass_refused'); return unauthorized('dev_bypass_refused'); }
    if (opts.admit?.full(`dev:${dev}`)) { logRefusal(kind, 'capacity'); return unavailable(); }
    const body = await readBody(request, opts.bodyCap);
    if (!body || body === 'too_large') return refuse(413, 'too_large', 'Request too large');
    const release = opts.admit?.take(`dev:${dev}`);
    if (release === null) { logRefusal(kind, 'capacity'); return unavailable(); }
    const inbox = opts.isInbox?.(body);
    const quota = appLimits.dev[kind];
    const allowed = inbox
      ? quota.remaining(dev) >= 2 && reserveShared(kind, ip, `dev:${dev}`) && quota.take(dev, 1)
      : quota.take(dev, 1) && reserveShared(kind, ip);
    if (allowed) return release ? { body, release } : { body };
    release?.();
    return inbox ? inboxLimit(kind) : overLimit();
  }

  const config = attestConfig(env);
  if (!config) { logRefusal(kind, 'not_configured'); return unavailable(); }
  const keyId = request.headers.get('x-app-attest-key');
  const header = request.headers.get('x-app-attest-assertion');
  if (!validKeyId(keyId) || !header) { logRefusal(kind, 'missing_assertion'); return unauthorized('missing_assertion'); }

  // Reserve before any await so a parallel burst cannot pass the IP limit.
  const refund = appLimits.failures.reserve(ip, 1);
  if (!refund) { logRefusal(kind, 'failure_limit'); return overLimit(); }
  let charged = false;
  let release: (() => void) | undefined;
  let accepted = false;
  const failed = (reason: string) => { charged = true; logRefusal(kind, reason); return unauthorized(reason); };
  const keyFailed = (reason: string) => { logRefusal(kind, reason); return unauthorized(reason); };
  try {
    // The header's key id is unverified. Check its budget without charging it.
    if (appLimits.keyFailures.remaining(keyId) === 0) { logRefusal(kind, 'key_failure_limit'); return overLimit(); }
    let assertion;
    try {
      assertion = parseAssertion(header, config.appId);
    } catch (error) {
      return failed(error instanceof AttestError ? error.reason : 'bad_assertion');
    }

    let key;
    try {
      key = await store.get(keyId);
    } catch {
      logRefusal(kind, 'store_unavailable');
      return unavailable(); // Reporting an outage as an unknown key would make every app re-attest.
    }
    if (!key) return failed('unknown_key');
    if (!config.environments.includes(key.environment)) { charged = true; logRefusal(kind, 'environment_refused'); return unauthorized('unknown_key'); }
    if (opts.admit?.full(keyId)) { logRefusal(kind, 'capacity'); return unavailable(); }

    const body = await readBody(request, opts.bodyCap);
    if (body === 'too_large') {
      charged = true;
      logRefusal(kind, 'too_large');
      return refuse(413, 'too_large', 'Request too large');
    }
    // A dropped upload is not charged as abuse.
    if (!body) { logRefusal(kind, 'body_read_failed'); return refuse(400, 'body_read_failed', 'The request did not arrive whole. Please try again.'); }
    if (!assertionSignatureValid(assertion, requestClientData(request.method, path, body), key.publicKey)) return failed('bad_signature');
    if (opts.admit) {
      const admitted = opts.admit.take(keyId);
      if (!admitted) { logRefusal(kind, 'capacity'); return unavailable(); }
      release = admitted;
    }

    // Reserve before the key's use so parallel replays cannot all pass.
    const keyRefund = appLimits.keyFailures.reserve(keyId, 1);
    if (!keyRefund) { logRefusal(kind, 'key_failure_limit'); return overLimit(); }
    // A shared refusal must advance the counter without spending the key's daily allowance.
    const inbox = opts.isInbox?.(body);
    const shared = reserveShared(kind, ip, inbox ? keyId : undefined);
    const cap = PER_KEY_DAILY[kind] - (inbox ? 1 : 0);
    const outcome: UseOutcome | null = await store.use(keyId, assertion.counter, kind, shared ? cap : 0).catch(() => null);
    if (outcome !== 'ok') shared?.();
    if (outcome === 'unknown') return keyFailed('unknown_key');
    if (outcome === 'stale') return keyFailed('stale_counter');
    keyRefund();
    if (!outcome) { logRefusal(kind, 'store_unavailable'); return unavailable(); }
    if (outcome === 'limit') {
      if (inbox) return inboxLimit(kind);
      if (shared) logRefusal(kind, 'key_limit');
      return overLimit();
    }
    accepted = true;
    return release ? { body, release } : { body };
  } finally {
    if (!charged) refund();
    if (!accepted) release?.();
  }
}

function reserveShared(kind: AppUseKind, ip: IpKey, inboxKey?: string): (() => void) | null {
  if (inboxKey && (appLimits.ip[kind].remaining(ip) < 2 || appLimits.machine[kind].remaining('machine') < 2 ||
    machineFiles.remaining('machine') < 2)) return null;
  const ipBack = appLimits.ip[kind].reserve(ip, 1);
  if (!ipBack) { logRefusal(kind, 'ip_limit'); return null; }
  const machineBack = appLimits.machine[kind].reserve('machine', 1);
  if (!machineBack) { ipBack(); logRefusal(kind, 'machine_limit'); return null; }
  const fileBack = kind === 'lab' ? machineFiles.reserve('machine', 1) : () => {};
  if (!fileBack) { ipBack(); machineBack(); logRefusal(kind, 'file_limit'); return null; }
  const refund = () => { ipBack(); machineBack(); fileBack(); };
  if (!inboxKey) return refund;
  const inboxBack = appLimits.inbox.reserve(inboxKey, 1);
  if (!inboxBack) { refund(); return null; }
  return () => { refund(); inboxBack(); };
}

// Use the raw bytes the app hashed. Never round-trip through UTF-8.
async function readBody(request: Request, cap: number): Promise<Buffer | 'too_large' | null> {
  try {
    return await readCappedBytes(request, cap);
  } catch (error) {
    return error instanceof Error && error.message === 'body too large' ? 'too_large' : null;
  }
}
