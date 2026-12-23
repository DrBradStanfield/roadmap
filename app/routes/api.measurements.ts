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

const checkGuestReportLimit = createRateLimiter<PlainKey>(5, 24 * 60 * 60_000, 30 * 60_000, { name: 'email capture per email' });
// A per-email limit alone lets one client enrol a whole address list.
// The IP limit is best-effort with a forwarded IP and a per-process map.
const checkCaptureIpLimit = createRateLimiter<IpKey>(20, 60 * 60_000, 30 * 60_000, { name: 'email capture per IP' });

// Only the email and optional reminder labels and due dates may cross to the server.
// Allow-listed labels only, never free text. The PDF stays in the browser.
const klaviyoCaptureSchema = z.object({
  email: z.email().max(254),
  schedule: scheduleSchema.optional(),
});


async function handleKlaviyoCapture(data: unknown, clientIp: IpKey) {
  try {
    const parsed = klaviyoCaptureSchema.safeParse(data);
    if (!parsed.success) {
      return Response.json({ success: false, error: 'Invalid request data' }, { status: 400 });
    }
    const { email, schedule } = parsed.data;
    // Check IP first so refused requests cannot evict another address's limit.
    if (!checkCaptureIpLimit(clientIp) || !checkGuestReportLimit(emailLimiterKey(email))) {
      return Response.json({ success: false, error: 'Email limit reached. Try again tomorrow.' }, { status: 429 });
    }
    // Only the email goes to Klaviyo.
    subscribeToKlaviyo({ email }).catch(() => {});

    // Never rotate or return an existing token on refresh. Keep cooldowns.
    let enrolment: Enrolment | null = null;
    if (schedule?.length) {
      try {
        enrolment = await enrolByEmail(email, 'typed', schedule);
      } catch (error) {
        Sentry.captureException(error, { tags: { feature: 'typed_reminder_enrol' } });
      }
    }

    // Send only on new enrolment. Refreshes and replayed captures after
    // unsubscribe must never trigger another plan-ready email.
    if (enrolment?.isNew) {
      sendPlanReadyEmail(email, 'guest', {
        schedule,
        unsubscribeUrl: buildUnsubscribeUrl(enrolment.token),
      }).catch(() => {});
      // Count new enrolments here so abuse enrolments count too.
      void recordServerEvent('reminder_optin', { provider: 'typed' });
    }
    // Never return enrolment state. It would reveal whether an address uses the tool.
    return Response.json({ success: true });
  } catch (error) {
    console.error('Klaviyo capture error:', safeErrorFields(error));
    Sentry.captureException(error, { tags: { feature: 'klaviyo_capture' } });
    return Response.json({ success: false, error: 'Failed to capture email' }, { status: 500 });
  }
}

// Only signed Shopify storefront calls may reach Klaviyo.
export async function action({ request }: ActionFunctionArgs) {
  await authenticate.public.appProxy(request);
  const body = await parseSimpleRequestJson(request) as { klaviyoCapture?: unknown } | typeof BODY_TOO_LARGE | null;
  if (body === BODY_TOO_LARGE) return Response.json({ success: false, error: 'Request too large' }, { status: 413 });
  if (body?.klaviyoCapture) {
    return handleKlaviyoCapture(body.klaviyoCapture, clientKey(request, 'shopify'));
  }
  return Response.json({ success: false, error: 'Unsupported request' }, { status: 400 });
}
