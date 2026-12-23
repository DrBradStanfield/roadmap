// The gateway verifies Shopify's signed query. Never trust or send a bare customer id.
// Never read address, price or payment details. Keep gateway tokens out of model context and logs.
import crypto from 'crypto';
import * as Sentry from '@sentry/react-router';
import { boundedMap, isLive, sweepExpired } from './rate-limiter';

export const SUBSCRIPTION_ACTIONS = ['pause', 'skip', 'cancel'] as const;
export type SubscriptionActionName = (typeof SUBSCRIPTION_ACTIONS)[number];
/** Must match the gateway's reason codes. */
export const SUBSCRIPTION_REASONS = ['too_expensive', 'have_enough', 'side_effects', 'no_difference', 'switching', 'taking_a_break', 'other'] as const;
export type SubscriptionReason = (typeof SUBSCRIPTION_REASONS)[number];

// Gateway tokens are single use and last 10 minutes.
// Each binds the customer, contract, action and contract state.
export interface SubscriptionActionState { ok: boolean; code?: string; token?: string; newDate?: string }
export interface SubscriptionEntry {
  ref: string;
  product: string;
  status: 'active' | 'paused';
  every: string | null;
  onPolicy: boolean;
  nextDate: string | null;
  actions: Record<SubscriptionActionName, SubscriptionActionState>;
}
export interface SubscriptionSummary { enabled: boolean; subscriptions?: SubscriptionEntry[]; note?: string; error?: string }

export interface SubscriptionCard {
  token: string;
  action: SubscriptionActionName;
  product: string;
  every: string | null;
  nextDate: string | null;
  newDate: string | null;
  reason: SubscriptionReason | null;
  status: 'active' | 'paused';
}
export interface SubscriptionProposal { ref: string; action: SubscriptionActionName; reason: SubscriptionReason | null }

export const SUBSCRIPTION_HELP_LINE =
  'You can change it in your account at https://account.microvitamin.com/, or email brad@microvitamin.com and we\'ll sort it out.';

// Never show or propose subscription changes on the education surface.
export function subscriptionActionsEnabled(): boolean {
  return process.env.CHAT_SUBSCRIPTION_ACTIONS === 'on'
    && process.env.CHAT_SURFACE === 'brand'
    && /^https?:\/\//.test(process.env.CS_GATEWAY_CHAT_URL ?? '')
    && (process.env.CHAT_GATEWAY_SECRET ?? '').length >= 32;
}

/** Preserves repeated query keys so the gateway can verify Shopify's app-proxy signature. */
export function proxyParams(request: Request): Record<string, string[]> {
  const params = new URL(request.url).searchParams;
  const out: Record<string, string[]> = {};
  for (const key of new Set(params.keys())) out[key] = params.getAll(key);
  return out;
}

/** Must match customer-service-gateway's canonical signing format (src/chat/auth.js). */
export function signGatewayRequest(
  { method, path, body, secret, now = Date.now(), nonce = crypto.randomBytes(16).toString('hex') }:
  { method: string; path: string; body: string; secret: string; now?: number; nonce?: string },
): Record<string, string> {
  const ts = String(now);
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const signature = crypto.createHmac('sha256', secret).update([method.toUpperCase(), path, ts, nonce, bodyHash].join('\n')).digest('hex');
  return { 'x-gateway-timestamp': ts, 'x-gateway-nonce': nonce, 'x-gateway-signature': signature };
}

// The array check does not validate individual subscription entries.
interface GatewaySummaryReply { ok?: unknown; enabled?: unknown; subscriptions?: SubscriptionEntry[]; note?: unknown; error?: unknown }

async function callGateway(path: string, payload: object, timeoutMs: number): Promise<GatewaySummaryReply | null> {
  const body = JSON.stringify(payload);
  const base = String(process.env.CS_GATEWAY_CHAT_URL).replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...signGatewayRequest({ method: 'POST', path, body, secret: String(process.env.CHAT_GATEWAY_SECRET) }) },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      // Signed-out customers and unsigned requests can return 403.
      if (res.status !== 403) reportGatewayError(`Subscription gateway: HTTP ${res.status}`);
      return null;
    }
    const data = await res.json();
    return data && data.ok === true ? data : null;
  } catch {
    reportGatewayError('Subscription gateway: request failed');
    return null;
  }
}

// Log only fixed messages and HTTP status codes. Never log customer input or response bodies.
function reportGatewayError(message: string): void {
  console.error(message);
  Sentry.captureMessage(message, { level: 'warning', tags: { feature: 'chat_subscriptions' } });
}

// TTL in milliseconds. Another machine can serve a stale summary for up to a minute.
// The gateway checks live contract state on confirm.
const SUMMARY_TTL = 60_000;
const SUMMARY_CACHE_MAX_KEYS = 10_000;
const summaryCache = new Map<string, { summary: SubscriptionSummary; expiresAt: number }>();
const expiresAtOf = (entry: { expiresAt: number }) => entry.expiresAt;
sweepExpired(summaryCache, expiresAtOf, 5 * 60_000);
const summaryRoom = boundedMap(summaryCache, expiresAtOf, { name: 'subscription summaries', maxKeys: SUMMARY_CACHE_MAX_KEYS });

// Use the signed-in customer's id. Cache hits bypass the gateway check.
export async function getCachedSubscriptions(request: Request, customerId: string): Promise<SubscriptionSummary | null> {
  if (!subscriptionActionsEnabled()) return null;
  const cached = summaryCache.get(customerId);
  if (cached && isLive(cached.expiresAt, Date.now())) return cached.summary;
  const data = await callGateway('/chat/subscriptions', { proxy: proxyParams(request) }, 4000);
  if (!data || data.enabled !== true) return null;
  const summary: SubscriptionSummary = {
    enabled: true,
    subscriptions: Array.isArray(data.subscriptions) ? data.subscriptions : [],
    ...(typeof data.note === 'string' ? { note: data.note } : {}),
    ...(typeof data.error === 'string' ? { error: data.error } : {}),
  };
  summaryRoom(customerId, Date.now());
  summaryCache.set(customerId, { summary, expiresAt: Date.now() + SUMMARY_TTL });
  return summary;
}

// Invalidate after every confirm.
export function invalidateSubscriptions(customerId: string): void { summaryCache.delete(customerId); }

const ACTION_LINE: Record<SubscriptionActionName, string> = { pause: 'pause', skip: 'skip the next order', cancel: 'cancel' };
const NO_REASON: Record<string, string> = {
  off_policy: 'not every 3 or 6 months',
  not_active: 'not active',
  near_billing: 'the next order is being processed',
  email_in_flight: 'a change is already in progress',
  chat_in_flight: 'a change is already in progress',
  held_unresolved: 'a recent change is still being checked',
  open_order: 'an order has already been placed and is not yet shipped; this change would not alter it, so send them to email',
  customer_limit: 'change limit reached for today',
  contract_limit: 'changed in the last hour',
  skip_limit: 'skipped too often recently',
  store_limit: 'busy',
  busy: 'busy',
  unavailable: 'unavailable right now',
};

// Keep this per-request block after the cached prefix.
export function formatSubscriptionBlock(summary: SubscriptionSummary): string {
  const subs = summary.subscriptions ?? [];
  const head = '## Your Subscriptions\n\nThe signed-in customer\'s subscriptions, read live from the store. Use only these facts.\n\n';
  if (summary.error || summary.note === 'unavailable') {
    return `${head}They could not be read right now. For any subscription change, say you can't do it here right now and give this line: "${SUBSCRIPTION_HELP_LINE}"`;
  }
  if (!subs.length) return `${head}The customer has no active or paused subscription.`;
  const lines = subs.map((s) => {
    const can = SUBSCRIPTION_ACTIONS.map((a) => {
      const st = s.actions?.[a];
      if (st?.ok) return `${ACTION_LINE[a]}: yes${a === 'skip' && st.newDate ? ` (moves it to ${st.newDate})` : ''}`;
      return `${ACTION_LINE[a]}: no (${NO_REASON[st?.code ?? ''] ?? 'not possible here'})`;
    }).join('; ');
    return `- ${s.ref}: ${s.product}, ${s.every ? `every ${s.every}` : 'interval unknown'}, ${s.status}${s.nextDate ? `, next order ${s.nextDate}` : ''}. Can ${can}.`;
  });
  return `${head}${lines.join('\n')}

### Changing one of these subscriptions (this replaces the earlier "Subscription changes" line for the subscriptions listed here)

- You can set up three changes for the customer to confirm: pause a subscription, skip its next order, or cancel it. When the customer clearly asks for one of these for a subscription listed above, and it shows "yes", call \`propose_subscription_change\` with its ref and the action. If they have more than one subscription and it is not clear which one they mean, ask which first.
- You never make the change. A card appears under your reply and the change happens only if the customer presses Confirm on it. Say so in one short line, such as "Press Confirm below to pause it." Never say it is done.
- A skip moves only the next order, one delivery interval later. Deliveries are every 3 or every 6 months only: never offer monthly deliveries, an earlier date, a date of their choosing, a different frequency, restarting a paused subscription, a product swap or a quantity change here.
- If they ask for monthly deliveries, another frequency or an earlier order date, say plainly that deliveries are every 3 or every 6 months and an order date can only move later. Do not point them to their account to do it, and do not give the line below.
- When a change shows "no", or they ask for anything else about a subscription (an address, a card, a product), say plainly that you can't do it here and give this line: "${SUBSCRIPTION_HELP_LINE}"
- You cannot see whether the customer pressed Confirm on an earlier card, and this list can lag a change by up to a minute. Never say an earlier card is still waiting, and never tell them not to press Confirm on one. If they ask what happened, say the card shows the result and their account at https://account.microvitamin.com/ has the current date.
- A reply that is only about their subscription needs no line about medical advice at the end.
- If they say why they want to cancel or pause, pass the closest reason code. Never ask them why.`;
}

/** Send on every brand-surface turn while enabled so the cached prompt prefix stays stable. */
export const PROPOSE_SUBSCRIPTION_CHANGE_TOOL = {
  name: 'propose_subscription_change',
  description:
    "Show the signed-in customer a card to confirm ONE change to ONE of their subscriptions listed under 'Your Subscriptions': " +
    'pause it, skip its next order, or cancel it. The change happens only if the customer presses Confirm on the card; you never make it. ' +
    'Use ONLY when the customer clearly asks for that change, and only for a subscription and action marked "yes" in that list. ' +
    'Never use it when there is no "Your Subscriptions" list.',
  input_schema: {
    type: 'object' as const,
    properties: {
      subscription: { type: 'string' as const, description: "The subscription's ref from the list, e.g. 'S1'." },
      action: { type: 'string' as const, enum: [...SUBSCRIPTION_ACTIONS] },
      reason: {
        type: 'string' as const,
        enum: [...SUBSCRIPTION_REASONS],
        description: 'Only for cancel or pause, and only if the customer said why. Omit otherwise.',
      },
    },
    required: ['subscription', 'action'],
  },
} as const;

export function parseSubscriptionProposal(blocks: Array<{ type: string; name?: string; input?: unknown }>): SubscriptionProposal | null {
  for (const b of blocks) {
    if (b.type !== 'tool_use' || b.name !== PROPOSE_SUBSCRIPTION_CHANGE_TOOL.name) continue;
    const input = (b.input ?? {}) as Record<string, unknown>;
    const ref = typeof input.subscription === 'string' && /^S\d{1,2}$/.test(input.subscription) ? input.subscription : null;
    const action = (SUBSCRIPTION_ACTIONS as readonly unknown[]).includes(input.action) ? input.action as SubscriptionActionName : null;
    if (!ref || !action) continue;
    const reason = action !== 'skip' && (SUBSCRIPTION_REASONS as readonly unknown[]).includes(input.reason) ? input.reason as SubscriptionReason : null;
    return { ref, action, reason };
  }
  return null;
}

export function subscriptionCard(summary: SubscriptionSummary | null, proposal: SubscriptionProposal | null): SubscriptionCard | null {
  if (!summary || !proposal) return null;
  const s = (summary.subscriptions ?? []).find((x) => x.ref === proposal.ref);
  const st = s?.actions?.[proposal.action];
  if (!s || !st?.ok || typeof st.token !== 'string') return null;
  return {
    token: st.token,
    action: proposal.action,
    product: s.product,
    every: s.every,
    nextDate: s.nextDate,
    newDate: st.newDate ?? null,
    reason: proposal.reason,
    status: s.status === 'paused' ? 'paused' : 'active',
  };
}

// Forward only the customer’s own confirmation. A 4xx refusal means nothing was written.
// With `unconfirmed`, the change may have happened.
export async function postSubscriptionAction(
  request: Request,
  token: string,
  reason: SubscriptionReason | null,
): Promise<{ status: string; code?: string; newDate?: string }> {
  const body = JSON.stringify({ proxy: proxyParams(request), token, ...(reason ? { reason } : {}) });
  const path = '/chat/subscription-action';
  const base = String(process.env.CS_GATEWAY_CHAT_URL).replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...signGatewayRequest({ method: 'POST', path, body, secret: String(process.env.CHAT_GATEWAY_SECRET) }) },
      body,
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    reportGatewayError('Subscription gateway: confirm request failed');
    return { status: 'unconfirmed' };
  }
  if (res.status >= 500) { reportGatewayError(`Subscription gateway: HTTP ${res.status}`); return { status: 'unconfirmed' }; }
  if (!res.ok) { reportGatewayError(`Subscription gateway: HTTP ${res.status}`); return { status: 'refused', code: 'unavailable' }; }
  let data: { ok?: unknown; status?: unknown; code?: unknown; newDate?: unknown } | null = null;
  try { data = await res.json(); } catch { return { status: 'unconfirmed' }; }
  if (!data || data.ok !== true || typeof data.status !== 'string') return { status: 'unconfirmed' };
  return {
    status: data.status,
    ...(typeof data.code === 'string' ? { code: data.code } : {}),
    ...(typeof data.newDate === 'string' ? { newDate: data.newDate } : {}),
  };
}
