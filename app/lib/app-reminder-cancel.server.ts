// The phone cannot prove the address, so the row stays when the schedule is emptied.
// Never reveal which tokens were known or echo or log a token or address.
import * as z from '../../packages/health-core/src/zod-classic';
import { appGate, appRoutesOff, readUpTo, type KeyStore } from './app-gate.server';
import { unavailable } from './app-routes.server';
import { SMALL_BODY_CAP } from './capped-body.server';
import { cancelByToken } from './reminder-v2.server';

/** The app sends remaining tokens in further requests. */
export const MAX_CANCEL_TOKENS = 8;

const bodySchema = z.object({ tokens: z.array(z.string().min(1).max(256)).min(1).max(MAX_CANCEL_TOKENS) }).strict();

const answer = (status: number, body: object) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function appReminderCancel(request: Request, store?: KeyStore): Promise<Response> {
  if (appRoutesOff()) return unavailable();
  // A cancel spends one chat unit.
  const gate = await appGate(request, { kind: 'chat', read: readUpTo(SMALL_BODY_CAP), store });
  if (gate instanceof Response) return gate;
  let parsed: unknown;
  try {
    parsed = JSON.parse(gate.body.toString('utf8'));
  } catch {
    parsed = null;
  }
  const input = bodySchema.safeParse(parsed);
  if (!input.success) return answer(400, { success: false, error: 'Invalid request' });
  const tokens = [...new Set(input.data.tokens)];
  // Try every token, so one that fails leaves no other on.
  const results = await Promise.allSettled(tokens.map((token) => cancelByToken(token, null)));
  // Never echo the store's error.
  if (results.some((r) => r.status === 'rejected')) return unavailable();
  return answer(200, { success: true, count: tokens.length });
}
