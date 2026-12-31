import { createHash, verify } from 'node:crypto';
import * as z from '../../packages/health-core/src/zod-classic';
import { challengeCodec, CHALLENGE_TTL_MS } from './app-attest.server';
import { streamLabRead } from './app-lab-read.server';
import { parseLabRequest } from './lab-extract-one.server';
import { readLabBody } from './lab-read-places.server';
import { appRoutesOff, bodyReadFailed, dailyKeyCap, inboxLimit, readUpTo, reserveShared, type AppUseKind } from './app-gate.server';
import { APP_CHAT_BODY_CAP, attestedChat, postOnly, unavailable } from './app-routes.server';
import { androidRoots } from './android-roots.server';
import { androidStatus } from './android-status.server';
import { verifyAndroid } from './android-attest.server';
import { SMALL_BODY_CAP } from './capped-body.server';
import { chatDocs } from './chat-system-prompt.server';
import { clientKey, type IpKey, type PlainKey } from './ip-key.server';
import { BODY_TOO_LARGE, parseSimpleRequestJson } from './local-first-route.server';
import { boundedMap, createQuotaCounter, DAY_MS, envCap, sweepExpired } from './rate-limiter';
import { supabaseAdmin } from './supabase-client.server';

const challenge = challengeCodec('android-attest-challenge/v1');
const spentUntil = new Map<string, number>();
const untilOf = (until: number) => until;
const roomForChallenge = boundedMap(spentUntil, untilOf, { name: 'android spent challenges', oneUse: true });
sweepExpired(spentUntil, untilOf, 60_000);
/** True once per challenge. A full table refuses, since dropping a live entry would let its challenge in again. */
function spend(token: string): boolean {
  const now = Date.now();
  if ((spentUntil.get(token) ?? 0) > now || !roomForChallenge(token, now)) return false;
  spentUntil.set(token, now + CHALLENGE_TTL_MS + 60_000);
  return true;
}

export const androidLimits = {
  spent: { take: spend, reset: () => spentUntil.clear() },
  attempts: createQuotaCounter<IpKey>(10, DAY_MS, 60_000, { name: 'android registration tries per IP' }),
  registered: createQuotaCounter<IpKey>(50, DAY_MS, 60_000, { name: 'android registrations per IP' }),
  failures: createQuotaCounter<IpKey>(200, DAY_MS, 60_000, { name: 'android failed turns per IP' }),
  keyFailures: createQuotaCounter<PlainKey>(20, DAY_MS, 60_000, { name: 'android failed turns per key' }),
  ip: createQuotaCounter<IpKey>(200, DAY_MS, 60_000, { name: 'android turns per IP' }),
  machine: createQuotaCounter<PlainKey>(envCap('ANDROID_CHAT_DAILY_CAP', process.env.ANDROID_CHAT_DAILY_CAP, 500, () => console.warn('configuration')), DAY_MS, 60_000, { name: 'android turns per machine' }),
};

const hex = /^[a-f0-9]{64}$/i;
const envelope = z.object({ challenge: z.string(), x5c: z.unknown().optional() });
const chain = z.array(z.string()).min(2).max(8);
const json = (status: number, body: object) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
function logLimit(_kind: AppUseKind, reason: string) {
  console.log(reason);
}

function refuse(status: number, reason: string) {
  console.log(reason);
  return json(status, { success: false, reason });
}

export async function androidRoute(request: Request, route: 'challenge' | 'register' | AppUseKind) {
  const signer = process.env.ANDROID_SIGNER_SHA256;
  if (process.env.ANDROID_APP_ENABLED !== 'on' || appRoutesOff() || !signer || !hex.test(signer) ||
      !androidRoots.length || !process.env.SHOPIFY_API_SECRET) return unavailable();
  if (request.method !== 'POST') return postOnly();
  if (route === 'challenge') return json(200, { challenge: challenge.newChallenge() });
  if (route === 'register') return register(request, Buffer.from(signer, 'hex'));
  if (route === 'lab') return signedRequest(request, route);
  if (process.env.CHAT_ENABLED === 'false' || chatDocs().kind === 'missing') return unavailable();
  return signedRequest(request, route);
}

async function register(request: Request, signer: Buffer) {
  const ip = clientKey(request, 'fly');
  const attempt = androidLimits.attempts.reserve(ip, 1);
  if (!attempt) return refuse(429, 'limit');
  const body = await parseSimpleRequestJson(request, SMALL_BODY_CAP);
  if (body === BODY_TOO_LARGE) return refuse(413, 'size');
  const parsed = envelope.safeParse(body);
  if (!parsed.success) return refuse(400, 'format');
  const token = parsed.data.challenge;
  if (!challenge.challengeValid(token) || !androidLimits.spent.take(token)) return refuse(401, 'challenge');
  const certificates = chain.safeParse(parsed.data.x5c);
  if (!certificates.success) return refuse(400, 'chain');
  let blocked;
  try {
    blocked = await androidStatus();
  } catch {
    attempt();
    return refuse(503, 'status');
  }
  let key;
  try {
    key = verifyAndroid({ chain: certificates.data, signer, roots: androidRoots, blocked,
      challenge: Buffer.from(token, 'base64url'), now: Date.now() });
  } catch {
    return refuse(401, 'attestation');
  }
  const success = androidLimits.registered.reserve(ip, 1);
  if (!success) return refuse(429, 'limit');
  try {
    const { error } = await supabaseAdmin!.from('android_attest_keys')
      .insert({ key_id: key.keyId, public_key: key.publicKey });
    if (error?.code === '23505') { success(); return refuse(409, 'duplicate'); }
    if (error) throw error;
    attempt();
    return json(200, { success: true, keyId: key.keyId });
  } catch {
    success();
    attempt();
    return refuse(503, 'storage');
  }
}

const readChat = readUpTo(APP_CHAT_BODY_CAP);

async function signedRequest(request: Request, kind: AppUseKind) {
  const start = Date.now();
  const ip = clientKey(request, 'fly');
  const id = request.headers.get('x-android-key');
  const signature = request.headers.get('x-android-signature');
  const count = request.headers.get('x-android-counter');
  if (!id || !/^[a-f0-9]{64}$/.test(id) || !signature || signature.length > 100 || !count ||
      !/^[1-9][0-9]*$/.test(count) || !Number.isSafeInteger(Number(count))) return refuse(401, 'headers');
  const limits = androidLimits;
  if (!limits.keyFailures.remaining(id)) return refuse(429, 'limit');
  const refund = limits.failures.reserve(ip, 1);
  if (!refund) return refuse(429, 'limit');
  let release: (() => void) | undefined;
  let charged = false;
  const failed = (status: number, reason: string) => { charged = true; return refuse(status, reason); };
  try {
    const { data, error } = await supabaseAdmin!.from('android_attest_keys').select('public_key').eq('key_id', id).maybeSingle();
    if (error) throw error;
    if (!data) return failed(401, 'unknown');
    const got = kind === 'lab' ? await readLabBody(request, ip, 'lab-read') : await readChat(request, ip);
    if (got === 'busy') return unavailable();
    if (got === 'too_large') return failed(413, 'size');
    if (!got) return kind === 'lab' ? bodyReadFailed() : refuse(400, 'incomplete');
    release = got.release;
    const { body } = got;
    if (kind === 'lab' && body.byteLength < Number(request.headers.get('content-length'))) return bodyReadFailed();
    const digest = createHash('sha256').update(body).digest('hex');
    const message = ['android', request.method, new URL(request.url).pathname, count, digest].join('\n');
    const sig = Buffer.from(signature, 'base64');
    if (sig.toString('base64') !== signature || !verify('sha256', Buffer.from(message), data.public_key, sig)) {
      return failed(401, 'signature');
    }
    const lab = kind === 'lab' ? parseLabRequest(body) : null;
    const refusal = await spendCounter(id, Number(count), ip, kind, lab?.inbox === true);
    if (refusal) return refusal;
    if (kind === 'chat') return attestedChat(request.url, body);
    if (!lab || !release) return json(400, { success: false, error: 'Invalid request' });
    const response = streamLabRead({ data: lab, start, release });
    release = undefined;
    return response;
  } catch {
    return refuse(503, 'storage');
  } finally {
    release?.();
    if (!charged) refund();
  }
}

function reserveChat(ip: IpKey) {
  const ipBack = androidLimits.ip.reserve(ip, 1);
  if (!ipBack) return null;
  const machineBack = androidLimits.machine.reserve('machine', 1);
  if (!machineBack) { ipBack(); return null; }
  return () => { ipBack(); machineBack(); };
}

async function spendCounter(id: string, count: number, ip: IpKey, kind: AppUseKind, inbox: boolean) {
  const keyBack = androidLimits.keyFailures.reserve(id, 1);
  if (!keyBack) return refuse(429, 'limit');
  const shared = kind === 'chat' ? reserveChat(ip) : reserveShared(kind, ip, inbox ? id : undefined, logLimit);
  let outcome;
  try {
    const result = await supabaseAdmin!.rpc('android_attest_use', {
      p_key_id: id, p_count: count, p_kind: kind, p_cap: shared ? dailyKeyCap(kind, inbox) : 0,
    });
    if (result.error) throw result.error;
    outcome = result.data;
  } finally {
    if (outcome !== 'ok') shared?.();
    if (outcome !== 'stale' && outcome !== 'unknown') keyBack();
  }
  if (outcome === 'stale' || outcome === 'unknown') return refuse(401, outcome);
  if (outcome === 'limit' || !shared) return inbox ? inboxLimit(kind, logLimit) : refuse(429, 'limit');
  if (outcome !== 'ok') return refuse(503, 'storage');
  return null;
}
