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

// Two readers give up at 20 seconds. A write cut short is unknown, so it waits longer, inside the 30 seconds a Resend webhook has.
const READ_LIMIT_MS = 10_000;
const WRITE_LIMIT_MS = 25_000;
const REPORT_EVERY_MS = 10 * 60_000;
let reportedAt = -Infinity;

/** Ends a request, its body included, at the limit or at the caller's own signal.
 *  A write that ends here may still have been applied: its outcome is unknown.
 *  A read sent as POST, such as an RPC, gets the write limit. */
const limitedFetch: typeof fetch = async (input, init) => {
  const method = init?.method ?? 'GET';
  const stop = new AbortController();
  const signal = init?.signal ? AbortSignal.any([init.signal, stop.signal]) : stop.signal;
  const timer = setTimeout(() => {
    if (Date.now() - reportedAt >= REPORT_EVERY_MS) {
      reportedAt = Date.now();
      captureAllowListedWarning('Supabase call timed out', ['supabase-time-out'], { tags: { method } });
    }
    // supabase-js sends a failed read again unless the error has this code.
    stop.abort(Object.assign(new Error('Supabase call timed out'), { name: 'TimeoutError', code: 'ABORT_ERR' }));
  }, method === 'GET' || method === 'HEAD' ? READ_LIMIT_MS : WRITE_LIMIT_MS);
  try {
    const res = await fetch(input, { ...init, signal });
    const body = await res.arrayBuffer();
    return new Response(body.byteLength ? body : null, res);
  } finally {
    clearTimeout(timer);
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
