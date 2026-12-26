import { type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import * as z from '../../packages/health-core/src/zod-classic';
import { createRateLimiter, DAY_MS } from '../lib/rate-limiter';
import { crossOriginJsonRoute, crossOriginPostOnly } from '../lib/local-first-route.server';
import { clientKey, hashedKey, scopedKey, type IpKey, type PlainKey } from '../lib/ip-key.server';
import {
  buildUnsubscribeUrl,
  cancelByToken,
  enrolByEmail,
  updateScheduleByToken,
  upsertVerifiedOptin,
  type Enrolment,
} from '../lib/reminder-v2.server';
import { emailLimiterKey, scheduleSchema, verifyGoogleIdToken } from '../lib/reminder-v2-request.server';
import { subscribeUnlessRefused } from '../lib/klaviyo.server';
import { sendPlanReadyEmail } from '../lib/email.server';
import { hashClientIp } from '../lib/supabase-guest.server';
import { recordServerEvent } from '../lib/product-events.server';

const allowRequest = createRateLimiter<IpKey>(20, 60_000, 10 * 60_000, { name: 'reminders requests per IP' });
// Address-only opt-ins can name any inbox, so rate-limit by email and hashed IP.
const allowOptinEmail = createRateLimiter<PlainKey>(5, DAY_MS, 30 * 60_000, { name: 'reminders opt-in per email' });
const allowOptinIp = createRateLimiter<IpKey>(20, 60 * 60_000, 30 * 60_000, { name: 'reminders opt-in per IP' });

const bodySchema = z.union([
  z.object({
    op: z.literal('optin'),
    provider: z.literal('google-drive'),
    idToken: z.string().min(1).max(4096),
    schedule: scheduleSchema,
    marketingEmail: z.email().max(320).optional(),
    newsletterShown: z.literal(true).optional(),
  }),
  z.object({
    op: z.literal('optin'),
    // Drive without a fresh ID token must use 'typed'. False verification could preserve a squatter’s cancel token.
    // Never send Dropbox or GitHub credentials here. They grant more than email verification.
    provider: z.enum(['dropbox', 'github', 'typed']),
    email: z.email().max(254),
    schedule: scheduleSchema,
    marketingEmail: z.email().max(320).optional(),
    newsletterShown: z.literal(true).optional(),
  }),
  z.object({
    op: z.literal('update'),
    token: z.string().min(1).max(256),
    schedule: scheduleSchema,
  }),
  z.object({
    op: z.literal('cancel'),
    token: z.string().min(1).max(256),
    idToken: z.string().min(1).max(4096).optional(),
  }),
]);

// Never allow localhost. Use text/plain because remix-serve rejects preflights with 405.
export async function loader({ request }: LoaderFunctionArgs) {
  return crossOriginPostOnly(request);
}

export async function action({ request }: ActionFunctionArgs) {
  const route = await crossOriginJsonRoute(request, bodySchema, error => {
    const ipHash = hashedKey(clientKey(request, 'fly'), hashClientIp);
    if (!allowRequest(ipHash)) return error(429, 'Too many requests');
    return { ipHash };
  });
  if (route instanceof Response) return route;
  const { json, input, error, context: { ipHash } } = route;

  if (input.op === 'optin') {
    let email: string;
    let enrolment: Enrolment;
    if (input.provider === 'google-drive') {
      const verified = await verifyGoogleIdToken(input.idToken);
      if (!verified) return error(401, 'Could not verify your email with Google');
      email = verified;
      enrolment = await upsertVerifiedOptin(email, input.schedule);
    } else {
      email = input.email.toLowerCase();
      // Check IP limit first so throttled IPs cannot pollute the per-email limiter map.
      if (!allowOptinIp(ipHash) || !allowOptinEmail(emailLimiterKey(email))) {
        return error(429, 'Too many requests');
      }
      // An address alone must never refresh a Google-verified row.
      enrolment = await enrolByEmail(email, input.provider, input.schedule);
    }

    // Klaviyo must never block or fail reminder opt-in.
    // Its own count in both limits: over it, skip the newsletter, never the reminder.
    if (input.marketingEmail && allowOptinIp(scopedKey('newsletter', ipHash)) && allowOptinEmail(`newsletter|${emailLimiterKey(input.marketingEmail)}`)) {
      void subscribeUnlessRefused(input.marketingEmail);
    }

    // Send once per enrolment, including abuse enrolments. A bounce or complaint
    // unenrols the address before the three-day quiet period ends.
    if (enrolment.isNew) {
      if (input.newsletterShown && (input.provider === 'google-drive' || input.provider === 'dropbox')) void subscribeUnlessRefused(email);
      sendPlanReadyEmail(email, 'cloud', {
        schedule: input.schedule,
        unsubscribeUrl: buildUnsubscribeUrl(enrolment.token),
      }).catch(() => {});
      void recordServerEvent('reminder_optin', { provider: input.provider });
    }
    // Always return the token to verified callers. New devices need it to update or cancel.
    if (enrolment.token) return json({ token: enrolment.token, email });
    // Never give an existing inbox’s cancel token to whoever typed its address.
    // The reply reveals enrolment, so keep the address and IP limits.
    return json({ refreshed: true, email });
  }

  if (input.op === 'update') {
    const found = await updateScheduleByToken(input.token, input.schedule);
    if (!found) return error(404, 'Unknown token');
    return json({ ok: true });
  }

  // Only a Google ID token verified for this inbox permits deletion. Otherwise leave a tombstone.
  await cancelByToken(input.token, input.idToken ? await verifyGoogleIdToken(input.idToken) : null);
  return json({ ok: true });
}
