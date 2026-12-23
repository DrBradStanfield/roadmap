import * as z from '@roadmap/health-core/zod';
import { answerOutcome, StorageError } from '@roadmap/health-core/adapter';
import { TRANSFER_DEADLINE_MS, timeoutDeadline } from '@roadmap/health-core/transfer-deadline';

const codeGrantSchema = z.object({
  accessToken: z.string().check(z.minLength(1)),
  refreshToken: z.optional(z.string().check(z.minLength(1))),
  expiresIn: z.number(),
  idToken: z.optional(z.string()),
});

// Even on 2xx, keep nothing without a non-empty access token and a finite expiry.
export async function codeGrantReply(res: Response): Promise<z.infer<typeof codeGrantSchema>> {
  if (!res.ok) {
    throw new StorageError(`Google Drive connect failed (${res.status}): ${await res.text()}`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
  }
  const reply = codeGrantSchema.safeParse(await res.json().catch(() => null));
  if (!reply.success) throw new StorageError('Google Drive sent an incomplete sign-in reply. Please reconnect.', undefined, undefined, undefined, undefined, 'no-answer');
  return reply.data;
}

type RefreshGrant = { accessToken: string; expiresIn: number; idToken?: string };

// A failed fetch or 2xx body read returns null. Treat it as transient, never a rejection.
// On 400/401, only Google's `invalid_grant` means the grant is dead.
export async function postRefreshGrant(url: string, refreshToken: string): Promise<{ status: number; json?: RefreshGrant | null; error?: unknown } | null> {
  // First render waits for refresh. Bound both the request and body read.
  const deadline = timeoutDeadline(TRANSFER_DEADLINE_MS.tokenRefresh);
  try {
    const res = await fetch(url, {
      method: 'POST',
      // Leave Content-Type to fetch to avoid a CORS preflight.
      body: JSON.stringify({ grantType: 'refresh', refreshToken }),
      signal: deadline.signal,
    });
    if (res.status === 400 || res.status === 401) {
      return { status: res.status, error: ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error };
    }
    // A 2xx JSON null still carries its HTTP status.
    return { status: res.status, json: res.ok ? ((await res.json()) as RefreshGrant | null) : undefined };
  } catch {
    return null;
  } finally {
    deadline.clear();
  }
}
