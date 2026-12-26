import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import jwt from 'jsonwebtoken';
import { captureAllowListedWarning } from './sentry-allow-listed.server';
export type { SupabaseClient };

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const supabaseJwtSecret = process.env.SUPABASE_JWT_SECRET;

if (!supabaseUrl || !supabaseServiceKey || !supabaseAnonKey || !supabaseJwtSecret) {
  console.warn('Supabase environment variables not fully configured');
}

// supabase-js starts a 30s token-refresh ticker that keeps per-request clients in memory.
// These clients use a fixed key or signed JWT, never an Auth session, so disable it.
const SERVER_AUTH = { autoRefreshToken: false } as const;

// The session store gives the same database 10 seconds per query.
const DB_LIMIT_MS = 10_000;
const REPORT_EVERY_MS = 10 * 60_000;
let reportedAt = -Infinity;

/** Ends a request, its body included, at the limit or at the caller's own signal.
 *  A write that ends here may still have been applied: its outcome is unknown. */
const limitedFetch: typeof fetch = async (input, init) => {
  const stop = new AbortController();
  const stopped = new Promise<never>((_, reject) => {
    stop.signal.addEventListener('abort', () => reject(stop.signal.reason), { once: true });
  });
  const caller = init?.signal;
  const onCaller = () => stop.abort(caller?.reason);
  if (caller?.aborted) onCaller();
  caller?.addEventListener('abort', onCaller, { once: true });
  const timer = setTimeout(() => {
    if (Date.now() - reportedAt >= REPORT_EVERY_MS) {
      reportedAt = Date.now();
      captureAllowListedWarning('Supabase call timed out', ['supabase-time-out'], { tags: { method: init?.method ?? 'GET' } });
    }
    // supabase-js sends a failed read again unless the error has this code.
    stop.abort(Object.assign(new Error('Supabase call timed out'), { name: 'TimeoutError', code: 'ABORT_ERR' }));
  }, DB_LIMIT_MS);
  const whole = async () => {
    const res = await fetch(input, { ...init, signal: stop.signal });
    const body = await res.arrayBuffer();
    return new Response(body.byteLength ? body : null, res);
  };
  try {
    return await Promise.race([whole(), stopped]);
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', onCaller);
  }
};

// Service-role client: bypasses RLS.
export const supabaseAdmin = supabaseUrl && supabaseServiceKey
  ? createClient(supabaseUrl, supabaseServiceKey, { auth: SERVER_AUTH, global: { fetch: limitedFetch } })
  : null;

// The JWT supplies the user's ID to auth.uid() for RLS policies.
export function createUserClient(userId: string): SupabaseClient {
  if (!supabaseUrl || !supabaseAnonKey || !supabaseJwtSecret) {
    throw new Error('Supabase environment variables not configured');
  }

  const token = jwt.sign(
    { sub: userId, role: 'authenticated', aud: 'authenticated' },
    supabaseJwtSecret,
    { algorithm: 'HS256', expiresIn: '1h' },
  );

  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: SERVER_AUTH,
    global: { fetch: limitedFetch, headers: { Authorization: `Bearer ${token}` } },
  });
}
