import { type ActionFunctionArgs } from "react-router";
import * as Sentry from '@sentry/react-router';
import * as z from '../../packages/health-core/src/zod-classic';
import { authenticate } from '../shopify.server';
import { subscribeToKlaviyo } from '../lib/klaviyo.server';
import { sendPlanReadyEmail } from '../lib/email.server';
import { buildUnsubscribeUrl, enrolByEmail, type Enrolment } from '../lib/reminder-v2.server';
import { emailLimiterKey, scheduleSchema } from '../lib/reminder-v2-request.server';
import { recordServerEvent } from '../lib/product-events.server';
import { BODY_TOO_LARGE, parseSimpleRequestJson } from '../lib/local-first-route.server';
import { clientKey, type IpKey, type PlainKey } from '../lib/ip-key.server';
import { createRateLimiter } from '../lib/rate-limiter';
import { safeErrorFields } from '../lib/safe-error-fields.server';

const checkGuestReportLimit = createRateLimiter<PlainKey>(5, 24 * 60 * 60_000, 30 * 60_000, { name: 'email capture per email' }); // 5/day per email
// Per-IP as well as per-victim-email: the email limiter bounds harm to ONE
// address but nothing stopped one client enrolling a whole address LIST
// (N strangers' emails at rest + N sends from our domain). Best-effort — the
// proxy's forwarded IP and a per-process Map — but it turns bulk abuse from
// free into work (review 2026-08-14).
const checkCaptureIpLimit = createRateLimiter<IpKey>(20, 60 * 60_000, 30 * 60_000, { name: 'email capture per IP' }); // 20/hour per IP

// ---------------------------------------------------------------------------
// Klaviyo capture (local-first v2) — the "Get Your Personalized Plan" button.
// The ONLY thing that crosses to the server is the email address: subscribe it
// to the Klaviyo guest list, and (US-22) send the plan-ready email, which
// carries no health data of any kind. NO report build — the PDF is still
// generated client-side in the browser and remains the actual delivery.
//
// This is ALL that remains of the old /api/measurements endpoint. The v2 widget
// is local-first (the user's data lives in their own cloud), so the legacy
// per-user CRUD + guest-report-email paths were torn down at the 2026-06-12
// production cutover.
// ---------------------------------------------------------------------------
// US-23 AC1: the capture MAY carry the client-computed reminder schedule —
// labels validated against health-core's allow-list (never free text), length-
// capped, categories closed. This is the constitution's entire permitted
// server footprint: labels + due dates + the email. Optional so an old cached
// widget bundle (email-only body) keeps working.
const klaviyoCaptureSchema = z.object({
  email: z.email().max(254),
  schedule: scheduleSchema.optional(),
});

// US-22: the plan-ready send lives in email.server so the template and the
// send stay together (and so the no-health-data test can target the builder).

async function handleKlaviyoCapture(data: unknown, clientIp: IpKey) {
  try {
    const parsed = klaviyoCaptureSchema.safeParse(data);
    if (!parsed.success) {
      return Response.json({ success: false, error: 'Invalid request data' }, { status: 400 });
    }
    const { email, schedule } = parsed.data;
    // IP first: a request the IP limit refuses never reaches the email map, so it cannot
    // push another address's used-up day out of that bounded map (S-22).
    if (!checkCaptureIpLimit(clientIp) || !checkGuestReportLimit(emailLimiterKey(email))) {
      return Response.json({ success: false, error: 'Email limit reached. Try again tomorrow.' }, { status: 429 });
    }
    // Email only: the address goes to the guest list and nothing else. Fire-and-
    // forget so a Klaviyo hiccup never blocks the user's plan.
    subscribeToKlaviyo({ email }).catch(() => {});

    // US-23 AC1: typed-lane reminder enrolment. AWAITED (unlike the sends)
    // because the response reports `enrolled` — the client's reminder_optin
    // event must count NEW enrolments, not attempts or refreshes — but a
    // Supabase error degrades to enrolled:false rather than failing a capture
    // whose PDF the user already has. enrolByEmail never rotates or returns an
    // existing row's token, keeps cooldowns on a refresh, and tells us whether
    // this address was new.
    let enrolment: Enrolment | null = null;
    if (schedule?.length) {
      try {
        enrolment = await enrolByEmail(email, 'typed', schedule);
      } catch (error) {
        Sentry.captureException(error, { tags: { feature: 'typed_reminder_enrol' } });
      }
    }

    // US-22 AC1/AC2 + US-23 AC8: the plan-ready email fires ONLY on a NEW
    // enrolment — the one path that proves this address wasn't already known.
    // Every other body shape reaching this line is an attacker or a stale
    // cached bundle, and each was a bypass of the "one email per address ever"
    // bound before 2026-08-14's review: a schedule-less body sent per-capture;
    // a capture against a cloud-enrolled address (now a plain refresh)
    // sent per-capture to exactly the most engaged users; and unsubscribe+
    // re-capture minted a fresh isNew (closed by the tombstone in
    // unsubscribeByToken, which makes a replayed capture a refresh instead).
    // The email carries the calendar (labels + dates, the permitted footprint)
    // and the one-click unsubscribe (AC5). Fire-and-forget — a Resend outage
    // must never surface to a user who already has their plan. The capture
    // button is the guest lane: its email says the plan lives in the browser
    // it was made in (US-22 AC12).
    if (enrolment?.isNew) {
      sendPlanReadyEmail(email, 'guest', {
        schedule,
        unsubscribeUrl: buildUnsubscribeUrl(enrolment.token),
      }).catch(() => {});
      // Counted HERE, not by the client: the server is the only party that
      // knows the enrolment landed, and counting server-side also counts
      // abuse enrolments — a client-side event would let an attacked system
      // report optout > optin and look broken (review 2026-08-14).
      void recordServerEvent('reminder_optin', { provider: 'typed' });
    }
    // The response is CONSTANT — no enrolled field. Echoing enrolment state
    // made the endpoint a membership oracle: "enrolled:false" told any
    // storefront visitor that victim@example.com already uses the tool.
    // No audit row written here — capture volume is now reported on the admin
    // dashboard straight from the Klaviyo list (the source of truth, with true
    // lifetime totals), so this path stores no email/PII and no tally at all.
    return Response.json({ success: true });
  } catch (error) {
    console.error('Klaviyo capture error:', safeErrorFields(error));
    Sentry.captureException(error, { tags: { feature: 'klaviyo_capture' } });
    return Response.json({ success: false, error: 'Failed to capture email' }, { status: 500 });
  }
}

// POST { klaviyoCapture: { email } } — the only surviving operation. The Shopify
// app-proxy HMAC signature is still validated so only signed storefront calls
// reach Klaviyo.
export async function action({ request }: ActionFunctionArgs) {
  await authenticate.public.appProxy(request);
  const body = await parseSimpleRequestJson(request) as { klaviyoCapture?: unknown } | typeof BODY_TOO_LARGE | null;
  if (body === BODY_TOO_LARGE) return Response.json({ success: false, error: 'Request too large' }, { status: 413 });
  if (body?.klaviyoCapture) {
    return handleKlaviyoCapture(body.klaviyoCapture, clientKey(request, 'shopify'));
  }
  return Response.json({ success: false, error: 'Unsupported request' }, { status: 400 });
}
