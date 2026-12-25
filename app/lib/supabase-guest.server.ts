import crypto from 'node:crypto';
import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import { logAudit } from './supabase-identity.server';
import { safeErrorFields } from './safe-error-fields.server';
import { createRateLimiter } from './rate-limiter';
import { hashedKey, ipBucket, perKindLimit, type IpKey } from './ip-key.server';

// IP lookup tables are useless without the HMAC key.
// HKDF info separates this key from the Shopify app-proxy signature.
export function hashClientIp(ip: string): string {
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) throw new Error('SHOPIFY_API_SECRET is not configured');
  const key = crypto.hkdfSync('sha256', secret, Buffer.alloc(0), 'guest-ip/v1', 32);
  return crypto.createHmac('sha256', Buffer.from(key)).update(ip, 'utf8').digest('base64url');
}

// The per-process limit resets on redeploy and scales with Fly machine count.
// IPv6 addresses share a /64 limit. Sessions stay bound to the full address.
const GUEST_SESSIONS_PER_HOUR = perKindLimit({ v4: 10, 'v6-bucket': 30, unknown: 10 });
const takeGuestSession = createRateLimiter<IpKey>(GUEST_SESSIONS_PER_HOUR, 60 * 60_000, 10 * 60_000, { name: 'guest sessions per IP' });

export interface GuestSessionResult {
  // Also the profile id for createUserClient.
  sessionId: string;
  sessionToken: string;
}

// A failed step leaves an orphan. Report it and continue cleanup.
// Never report the raw Postgres error. It can echo the guest id.
async function cleanupStep(step: 'profile' | 'auth_user', run: () => PromiseLike<{ error: unknown }>): Promise<void> {
  let code: string;
  try {
    const { error } = await run();
    if (!error) return;
    code = safeErrorFields(error).code;
  } catch {
    code = 'thrown';
  }
  Sentry.captureException(new Error('Guest session cleanup failed'), {
    tags: { feature: 'guest_chat', subsystem: 'guest_session_cleanup', step, code },
  });
}

async function removeGhost(admin: NonNullable<typeof supabaseAdmin>, sessionId: string): Promise<void> {
  await cleanupStep('profile', () => admin.from('profiles').delete().eq('id', sessionId));
  await cleanupStep('auth_user', () => admin.auth.admin.deleteUser(sessionId));
}

export async function getOrCreateGuestSession(
  ip: string,
  sessionToken?: string | null,
): Promise<GuestSessionResult> {
  if (!supabaseAdmin) throw new Error('Supabase admin client not configured');

  // Use raw IP only to derive the address and bucket hashes. Store and compare hashes only.
  const ipHash = hashClientIp(ip);
  const limitKey = hashedKey(ipBucket(ip), hashClientIp);

  // Check existing session before the rate limit so returning guests are not penalized.
  if (sessionToken) {
    const { data: session, error } = await supabaseAdmin
      .from('guest_chat_sessions')
      .select('id, session_token, ip_address')
      .eq('session_token', sessionToken)
      .maybeSingle();
    // Postgres answers 22P02 for a token that is not a UUID. It names no session.
    if (error && error.code !== '22P02') {
      console.error('Failed to read guest session:', safeErrorFields(error));
      throw new Error('Failed to read guest session');
    }

    if (session && session.ip_address === ipHash) {
      return { sessionId: session.id, sessionToken: session.session_token };
    }
  }

  if (!takeGuestSession(limitKey)) throw new GuestRateLimitError('Too many requests');

  const guestEmail = `guest-${crypto.randomUUID()}@guest.internal`;
  const { data: authUser, error: authError } = await supabaseAdmin.auth.admin.createUser({
    email: guestEmail,
    email_confirm: true,
    user_metadata: { is_guest: true },
  });

  if (authError || !authUser?.user) {
    console.error('Failed to create guest auth user:', safeErrorFields(authError));
    throw new Error('Failed to create guest session');
  }

  const sessionId = authUser.user.id;

  const { error: profileError } = await supabaseAdmin
    .from('profiles')
    .upsert({ id: sessionId, email: guestEmail, is_guest: true }, { onConflict: 'id' });

  if (profileError) {
    await removeGhost(supabaseAdmin, sessionId);
    console.error('Failed to create guest profile:', safeErrorFields(profileError));
    throw new Error('Failed to create guest session');
  }

  const { data: newSession, error: sessionError } = await supabaseAdmin
    .from('guest_chat_sessions')
    .insert({ id: sessionId, ip_address: ipHash })
    .select('session_token')
    .single();

  if (sessionError || !newSession) {
    await removeGhost(supabaseAdmin, sessionId);
    console.error('Failed to create guest session:', safeErrorFields(sessionError));
    throw new Error('Failed to create guest session');
  }

  logAudit(null, 'GUEST_SESSION_CREATED', 'guest_chat', sessionId);
  return { sessionId, sessionToken: newSession.session_token };
}

export class GuestRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GuestRateLimitError';
  }
}
