import type { ActionFunctionArgs } from 'react-router';
import * as Sentry from '@sentry/node';
import { verifyResendSignature, parseResendEvent } from '../lib/resend-webhook.server';
import { suppressInKlaviyo } from '../lib/klaviyo.server';
import { deleteByEmail } from '../lib/reminder-v2.server';
import { recordServerEvent } from '../lib/product-events.server';
import { cappedBody } from '../lib/capped-body.server';

// Register on commerce only. Both Fly apps share the Resend account and cleanup targets.
// Resend authenticates with a Svix signature. Trust nothing in the body until it passes.
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  // Anyone can reach this route on Fly, so cap the body first.
  // The signature covers the exact bytes. Never parse and re-serialise before verification.
  const rawBody = await cappedBody(request, 256 * 1024);
  if (rawBody === null) return new Response('Payload too large', { status: 413 });
  const verdict = verifyResendSignature(
    rawBody,
    {
      id: request.headers.get('svix-id'),
      timestamp: request.headers.get('svix-timestamp'),
      signature: request.headers.get('svix-signature'),
    },
    process.env.RESEND_WEBHOOK_SECRET,
  );

  if (!verdict.ok) {
    console.warn(`Resend webhook rejected: ${verdict.reason}`);
    return new Response('Unauthorized', { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  const { kind, emails } = parseResendEvent(payload);
  if (kind === 'ignored') return Response.json({ ok: true, action: 'ignored' });

  let cleanupFailed = false;
  for (const email of emails) {
    // A Klaviyo outage must not leave a dead address enrolled for reminders.
    const [suppressed, unenrolled] = await Promise.allSettled([
      suppressInKlaviyo(email),
      deleteByEmail(email),
    ]);
    const failure = suppressed.status === 'fulfilled' && typeof suppressed.value === 'object'
      ? suppressed.value : null;
    cleanupFailed ||= suppressed.status === 'rejected'
      || failure?.retryable === true || unenrolled.status === 'rejected';
    if (suppressed.status === 'rejected' || failure) {
      Sentry.captureException(new Error('Resend webhook suppression failed'), {
        tags: { feature: 'resend_webhook', step: 'klaviyo' },
        extra: { status: failure?.status ?? null },
      });
    }
    if (unenrolled.status === 'rejected') {
      Sentry.captureException(new Error('Resend webhook reminder cleanup failed'), { tags: { feature: 'resend_webhook', step: 'reminders' } });
    }
  }

  if (cleanupFailed) {
    return Response.json({ ok: false, error: 'Cleanup incomplete' }, { status: 503 });
  }

  // Not awaited: Resend sends the event again when the answer is late. It never rejects.
  void recordServerEvent(kind === 'complained' ? 'report_email_complained' : 'report_email_bounced');
  return Response.json({ ok: true, action: kind, count: emails.length });
}

export function loader() {
  return new Response('Method not allowed', { status: 405 });
}
