import * as Sentry from '@sentry/react-router';
import { unconfirmed } from '../lib/write-answer.server';
import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router';
import { unsubscribeByToken } from '../lib/reminder-v2.server';
import { recordServerEvent } from '../lib/product-events.server';

// The token must work without sign-in. Mail scanners prefetch GETs, so GET only asks for confirmation.
// RFC 8058 inbox buttons POST directly. Keep the tombstone or the opt-out won't stick.

function page(title: string, body: string, status = 200): Response {
  return new Response(
    `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${title}</title></head>
<body style="margin:0;padding:40px 16px;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:480px;margin:0 auto;background:#fff;border-radius:8px;padding:32px;text-align:center;">
    <h1 style="font-size:20px;color:#1a1a1a;margin:0 0 16px;">${title}</h1>
    ${body}
  </div>
</body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

export async function loader({ request }: LoaderFunctionArgs) {
  const token = new URL(request.url).searchParams.get('token');
  if (!token) return page('Link invalid', '<p style="color:#555;">This unsubscribe link is missing its token.</p>');
  return page(
    'Unsubscribe from health reminders?',
    `<p style="color:#555;font-size:15px;line-height:1.5;margin:0 0 24px;">
       You'll stop receiving reminder emails from Dr Brad's health plan tool.
       Your health data is unaffected.
     </p>
     <form method="post">
       <button type="submit" style="background:#dc3545;color:#fff;border:none;border-radius:6px;padding:12px 28px;font-size:15px;font-weight:600;cursor:pointer;">
         Unsubscribe
       </button>
     </form>`,
  );
}

export async function action({ request }: ActionFunctionArgs) {
  const token = new URL(request.url).searchParams.get('token');
  if (!token) return page('Link invalid', '<p style="color:#555;">This unsubscribe link is missing its token.</p>');
  let provider;
  try {
    provider = await unsubscribeByToken(token);
  } catch (error) {
    if (!unconfirmed(error)) throw error;
    Sentry.captureException(new Error('Reminder unsubscribe not confirmed'));
    return page('Unsubscribe', '<p>We could not confirm that you are unsubscribed. Please try again in a minute.</p>', 503);
  }
  if (provider) await recordServerEvent('reminder_optout', { provider });
  return page(
    "You're unsubscribed",
    `<p style="color:#555;font-size:15px;line-height:1.5;margin:0;">
       No more reminder emails will be sent to you. You can turn reminders back
       on anytime from the health plan tool.
     </p>`,
  );
}
