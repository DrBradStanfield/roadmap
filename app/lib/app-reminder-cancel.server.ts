/**
 * POST reminders-cancel (US-25 AC16c): the iPhone's erase stops the email
 * reminders its record had opted into, as the web's erase does (US-11 AC4c).
 * The gate is the chat route's own (App Attest, then its limits): a cancel
 * spends one chat unit. Each token's schedule is then emptied
 * (`cancelByToken(token, null)`); the phone cannot prove the address, so the
 * row stays. The answer is a count of the tokens asked about: it never says
 * which were known, and no token or address is echoed or logged.
 */
import * as z from '../../packages/health-core/src/zod-classic';
import { appGate, appRoutesOff, type KeyStore } from './app-gate.server';
import { unavailable } from './app-routes.server';
import { SMALL_BODY_CAP } from './capped-body.server';
import { cancelByToken } from './reminder-v2.server';

/** At most this many tokens per request; the app sends the rest in further requests. */
export const MAX_CANCEL_TOKENS = 8;

// A token is bounded as the web's cancel bounds it (api.reminders-v2.ts).
const bodySchema = z.object({ tokens: z.array(z.string().min(1).max(256)).min(1).max(MAX_CANCEL_TOKENS) }).strict();

const answer = (status: number, body: object) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function appReminderCancel(request: Request, store?: KeyStore): Promise<Response> {
  if (appRoutesOff()) return unavailable();
  const gate = await appGate(request, { kind: 'chat', bodyCap: SMALL_BODY_CAP, store });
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
  try {
    for (const token of tokens) await cancelByToken(token, null);
  } catch {
    // The store's error is not echoed: the answer stays a count or a refusal.
    return unavailable();
  }
  return answer(200, { success: true, count: tokens.length });
}
