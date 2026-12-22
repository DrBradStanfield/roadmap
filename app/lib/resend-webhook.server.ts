import crypto from 'node:crypto';
import { sameBytes } from './crypto-compare.server';

// Reject stale requests to limit replay of a captured POST.
const MAX_SKEW_SECONDS = 5 * 60;

export type VerifyOutcome =
  | { ok: true }
  | { ok: false; reason: string };

export function verifyResendSignature(
  rawBody: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  secret: string | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): VerifyOutcome {
  if (!secret) return { ok: false, reason: 'RESEND_WEBHOOK_SECRET not configured' };
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return { ok: false, reason: 'missing svix headers' };

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: 'bad timestamp' };
  if (Math.abs(nowSeconds - ts) > MAX_SKEW_SECONDS) return { ok: false, reason: 'timestamp outside tolerance' };

  // The base64 key follows the optional `whsec_` prefix.
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = crypto
    .createHmac('sha256', key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest('base64');

  // During key rotation the Svix header may carry several `v1,<sig>` entries.
  const candidates = signature
    .split(' ')
    .map((part) => part.split(','))
    .filter(([version]) => version === 'v1')
    .map(([, sig]) => sig)
    .filter((sig): sig is string => Boolean(sig));

  const expectedBuf = Buffer.from(expected);
  const matched = candidates.some((candidate) => sameBytes(Buffer.from(candidate), expectedBuf));

  return matched ? { ok: true } : { ok: false, reason: 'signature mismatch' };
}

export type ResendEventKind = 'bounced' | 'complained' | 'ignored';

export interface ParsedResendEvent {
  kind: ResendEventKind;
  emails: string[];
}

// Only permanent bounces suppress. Treating a transient bounce as dead
// would silently unenroll a legitimate user from health reminders.
export function parseResendEvent(payload: unknown): ParsedResendEvent {
  const event = payload as {
    type?: unknown;
    data?: { to?: unknown; bounce?: { type?: unknown } };
  } | null;
  const type = typeof event?.type === 'string' ? event.type : '';
  const to = event?.data?.to;
  const emails = (Array.isArray(to) ? to : [to])
    .filter((value): value is string => typeof value === 'string' && value.includes('@'))
    .map((value) => value.trim().toLowerCase());

  if (!emails.length) return { kind: 'ignored', emails: [] };

  if (type === 'email.complained') return { kind: 'complained', emails };

  if (type === 'email.bounced') {
    const bounceType = event?.data?.bounce?.type;
    const permanent = typeof bounceType === 'string' && bounceType.toLowerCase() === 'permanent';
    return permanent ? { kind: 'bounced', emails } : { kind: 'ignored', emails };
  }

  return { kind: 'ignored', emails };
}
