import { Resend } from 'resend';
import { ROADMAP_URL } from '../routes/roadmap.open';
import * as Sentry from '@sentry/react-router';
import { recordServerEvent } from './product-events.server';
import { scrubText } from '../../packages/health-core/src/sentry-scrub';


const RESEND_API_KEY = process.env.RESEND_API_KEY;
const RESEND_FROM_EMAIL = process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';
// Links to our routes must use the app origin.
export const APP_BASE_URL = process.env.SHOPIFY_APP_URL || 'https://health-tool-app.fly.dev';
const ROADMAP_OPEN_URL = `${APP_BASE_URL}/roadmap/open`;

const resend = RESEND_API_KEY ? new Resend(RESEND_API_KEY) : null;


export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Resend can quote the recipient address in errors. Scrub it before it reaches logs.
function resendErrorText(error: { name?: string; message?: string }): string {
  return `${error.name ?? 'unknown'} — ${scrubText(error.message ?? JSON.stringify(error))}`;
}

function requireResendId(data: { id?: string } | null): string {
  if (!data?.id) throw new Error('Resend returned no error and no id — unexpected SDK response shape');
  return data.id;
}

// The Resend SDK returns `{ data, error }` for API failures without throwing.
export async function sendEmail(
  to: string,
  subject: string,
  html: string,
  replyTo?: string,
): Promise<{ id: string }> {
  if (!resend) throw new Error('Email service not configured');
  const { data, error } = await resend.emails.send({
    from: `Dr Brad Stanfield <${RESEND_FROM_EMAIL}>`,
    to,
    subject,
    html,
    ...(replyTo ? { replyTo } : {}),
  });
  if (error) {
    throw new Error(`Resend rejected an email: ${resendErrorText(error)}`);
  }
  return { id: requireResendId(data) };
}


import { formatReminderDate } from '../../packages/health-core/src/reminders';


// The SDK reports an abort as an error.
export async function sendReminderEmail(
  to: string,
  html: string,
  preferencesUrl: string,
  subject: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!resend) {
    console.warn('sendReminderEmail: Resend client not configured (RESEND_API_KEY missing)');
    Sentry.captureMessage('sendReminderEmail: Resend not configured', {
      level: 'warning',
      tags: { feature: 'reminder_email' },
    });
    return false;
  }

  try {
    const { data, error } = await resend.emails.send({
      from: `Dr Brad Stanfield <${RESEND_FROM_EMAIL}>`,
      to,
      subject,
      html,
      headers: {
        'List-Unsubscribe': `<${preferencesUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    }, { signal });
    if (error) {
      throw new Error(`Resend rejected a reminder: ${resendErrorText(error)}`);
    }
    requireResendId(data);
    return true;
  } catch (error) {
    console.error('Error sending reminder email:', error);
    Sentry.captureException(error, { tags: { feature: 'reminder_email' } });
    return false;
  }
}


const FEEDBACK_EMAIL = process.env.FEEDBACK_EMAIL || 'brad@drstanfield.com';

export async function sendFeedbackEmail(
  userEmail: string,
  message: string,
  customerId: string | null,
): Promise<boolean> {
  if (!resend) {
    console.log('Resend not configured, skipping feedback email');
    return false;
  }

  try {
    const customerLine = customerId ? `Customer ID: ${customerId}` : 'Guest user';
    const timestamp = new Date().toISOString();

    const { data, error } = await resend.emails.send({
      from: `Health Roadmap Feedback <${RESEND_FROM_EMAIL}>`,
      to: FEEDBACK_EMAIL,
      subject: 'Health Roadmap Feedback',
      replyTo: userEmail,
      text: `${customerLine}\nTime: ${timestamp}\nFrom: ${userEmail}\n\n${message}`,
    });
    if (error) {
      throw new Error(`Resend rejected a feedback email: ${resendErrorText(error)}`);
    }
    requireResendId(data);
    return true;
  } catch (error) {
    console.error('Error sending feedback email:', error);
    Sentry.captureException(error, { tags: { feature: 'feedback_email' } });
    return false;
  }
}


function reminderItem(title: string, description: string, color: string): string {
  return `
    <div style="margin:0 0 12px;padding:12px;background:#f8f9fa;border-radius:4px;border-left:3px solid ${color};">
      <div style="color:#1a1a1a;font-size:14px;font-weight:600;margin:0 0 4px;">${title}</div>
      <div style="color:#555;font-size:13px;line-height:1.4;">${description}</div>
    </div>
  `;
}


// Google Calendar all-day events have an exclusive end date.
// The saved description shows the URL. A fly.dev redirect there reads as phishing.
export function googleCalendarUrl(label: string, dueAt: string): string {
  const day = dueAt.replace(/-/g, '');
  const next = new Date(`${dueAt}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const nextDay = next.toISOString().slice(0, 10).replace(/-/g, '');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: label,
    dates: `${day}/${nextDay}`,
    details: `From your Health Roadmap. Reopen your plan: ${ROADMAP_URL}`,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

// The latest email may be the only surviving copy of the schedule. Labels and dates only.
function scheduleSection(schedule: Array<{ label: string; dueAt: string }>): string {
  if (schedule.length === 0) return '';
  const rows = [...schedule]
    .sort((a, b) => (a.dueAt < b.dueAt ? -1 : 1))
    .map(
      (item) => `
      <tr>
        <td style="padding:6px 0;color:#333;font-size:14px;">${escapeHtml(item.label)}</td>
        <td style="padding:6px 0 6px 12px;color:#555;font-size:14px;white-space:nowrap;">${formatReminderDate(item.dueAt)}</td>
        <td style="padding:6px 0 6px 12px;font-size:13px;white-space:nowrap;">
          <a href="${googleCalendarUrl(item.label, item.dueAt)}" style="color:#2563eb;text-decoration:underline;">Add to calendar</a>
        </td>
      </tr>`,
    )
    .join('');
  return `
      <div style="background:#f8f9fa;border-radius:6px;padding:16px;margin:24px 0 0;">
        <p style="color:#1a1a1a;font-size:14px;font-weight:600;margin:0 0 8px;">Your full check-up calendar</p>
        <table style="border-collapse:collapse;">${rows}</table>
      </div>`;
}

// Unsubscribe must be prominent in the body. A mistyped address can belong to a stranger.
function prominentUnsubscribeBlock(unsubscribeUrl: string): string {
  return `
      <div style="border:1px solid #e5e7eb;border-radius:6px;padding:14px;margin:24px 0 0;text-align:center;">
        <p style="color:#555;font-size:13px;line-height:1.5;margin:0;">
          Didn't ask for these reminders, or got this by mistake?
          <a href="${unsubscribeUrl}" style="color:#2563eb;text-decoration:underline;">Stop them with one click</a>. No sign-in, no questions.
        </p>
      </div>`;
}

const SERVER_FOOTPRINT = "Dr Brad's server keeps your reminder calendar and this email address. Your plan is not stored there.";

// Labels carry no result, so the server cannot tell a follow-up from a routine item.
const FOLLOWUP_LINE = 'If you have a follow-up to arrange or a result to record, open the Health Roadmap.';

// The button cannot promise the plan. It lives wherever the reader saved it.
const OPEN_TOOL_LABEL = 'Open the Health Roadmap';

// No name, values or reasoning. The server stores no name.
export function buildReminderV2EmailHtml(
  dueItems: Array<{ label: string; dueAt: string }>,
  unsubscribeUrl: string,
  options: {
    // Include both due and upcoming items.
    fullSchedule?: Array<{ label: string; dueAt: string }>;
  } = {},
): string {
  const items = dueItems
    .map((item) =>
      reminderItem(
        `${escapeHtml(item.label)}, due ${formatReminderDate(item.dueAt)}`,
        'Please book this with your doctor.',
        '#f0ad4e',
      ),
    )
    .join('');

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;">A health item on your plan is due</div>
  <div style="max-width:600px;margin:0 auto;background:#ffffff;">

    <div style="background:#2563eb;padding:32px 24px;text-align:center;">
      <h1 style="color:#ffffff;margin:0;font-size:24px;font-weight:600;">Dr Brad's Health Reminder</h1>
    </div>

    <div style="padding:24px;">
      <p style="color:#333;font-size:16px;line-height:1.5;margin:0 0 20px;">Hello,</p>
      <p style="color:#333;font-size:16px;line-height:1.5;margin:0 0 24px;">
        When you set up your health plan, you asked to be reminded when these items came due:
      </p>

      ${items}

      <p style="color:#333;font-size:16px;line-height:1.5;margin:0 0 24px;">${FOLLOWUP_LINE}</p>

      <div style="text-align:center;margin:32px 0;">
        <a href="${ROADMAP_OPEN_URL}?src=reminder"
           style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:6px;font-size:16px;font-weight:600;">
          ${OPEN_TOOL_LABEL}
        </a>
      </div>

      ${scheduleSection(options.fullSchedule ?? [])}
      ${prominentUnsubscribeBlock(unsubscribeUrl)}

      <div style="background:#f8f9fa;border-radius:6px;padding:16px;margin:24px 0 0;">
        <p style="color:#666;font-size:13px;line-height:1.5;margin:0;">
          <strong>Disclaimer:</strong> This tool provides educational information only. It is not medical advice and should not be used to diagnose or treat health conditions. Always consult your healthcare provider before making changes to your health regimen.
        </p>
      </div>
    </div>

    <div style="padding:16px 24px;text-align:center;border-top:1px solid #eee;">
      <p style="color:#999;font-size:12px;margin:0 0 4px;">${SERVER_FOOTPRINT}</p>
      <p style="color:#999;font-size:12px;margin:0;">
        <a href="${unsubscribeUrl}" style="color:#999;text-decoration:underline;">Unsubscribe</a>
      </p>
    </div>
  </div>
</body>
</html>`;
}


export type PlanLane = 'guest' | 'cloud';

// Safari may clear a saved plan after a week without a visit.
// Never imply the button brings a guest plan to another device.
const WHERE_YOUR_PLAN_LIVES: Record<PlanLane, string[]> = {
  guest: [
    'Your plan is saved in the browser you made it in, and in the PDF if you saved one. On another phone, computer or browser, the tool starts empty. Safari can also clear a saved plan after a week without a visit.',
    'To have your plan on any device, open the tool in the browser you made it in and connect Google Drive or Dropbox.',
  ],
  cloud: [
    'Your plan is saved in your own cloud storage. On any phone, computer or browser, open the tool and connect the same account, and your plan loads.',
  ],
};

// No measurement, lab value, medication or result. The calendar carries labels and due dates only.
export function buildPlanReadyEmailHtml(
  lane: PlanLane,
  options: {
    schedule?: Array<{ label: string; dueAt: string }>;
    unsubscribeUrl?: string;
  } = {},
): string {
  const calendar = (options.schedule?.length ? scheduleSection(options.schedule) : '') +
    (options.unsubscribeUrl ? prominentUnsubscribeBlock(options.unsubscribeUrl) : '');
  const whereItLives = WHERE_YOUR_PLAN_LIVES[lane]
    .map((text) => `<p style="color:#333;font-size:15px;line-height:1.6;margin:0 0 16px;">${text}</p>`)
    .join('\n      ');
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#fff;">
    <div style="padding:24px;border-bottom:1px solid #eee;">
      <h1 style="font-size:20px;color:#1a1a1a;margin:0;">Your Health Roadmap is ready</h1>
    </div>
    <div style="padding:24px;">
      <p style="color:#333;font-size:15px;line-height:1.6;margin:0 0 16px;">
        Hi, well done on building your personalized health plan.
      </p>
      ${whereItLives}
      <p style="text-align:center;margin:8px 0 24px;">
        <a href="${ROADMAP_OPEN_URL}" style="display:inline-block;background:#0052a3;color:#fff;text-decoration:none;padding:12px 24px;border-radius:6px;font-size:15px;">${OPEN_TOOL_LABEL}</a>
      </p>
      <p style="color:#555;font-size:14px;line-height:1.6;margin:0 0 16px;">
        We'll also email you when something in your plan comes due: a blood
        test, a screening, or a medication review. That's a few emails a year at
        most, and every one has a one-click unsubscribe.
      </p>
      ${calendar}
      <p style="color:#555;font-size:14px;line-height:1.6;margin:${calendar ? '24px' : '0'} 0 16px;">
        You can reply to this email to let me know how your experience was with
        the Health Plan tool. I'd love to hear from you.
      </p>
      <p style="color:#333;font-size:15px;line-height:1.6;margin:0;">
        To your health,<br>Brad
      </p>
    </div>
    <div style="padding:16px 24px;text-align:center;border-top:1px solid #eee;">
      <p style="color:#999;font-size:12px;margin:0;">${SERVER_FOOTPRINT}</p>
    </div>
  </div>
</body>
</html>`;
}

// A failed send must never fail enrolment. The redirect counts clicks
// without putting the recipient's address in an analytics row.
export async function sendPlanReadyEmail(
  email: string,
  lane: PlanLane,
  options: { schedule?: Array<{ label: string; dueAt: string }>; unsubscribeUrl?: string } = {},
): Promise<boolean> {
  try {
    // Keep replyTo. The sending address may not accept inbound mail.
    await sendEmail(email, 'Your Health Roadmap is ready', buildPlanReadyEmailHtml(lane, options), FEEDBACK_EMAIL);
    await recordServerEvent('report_email_sent');
    return true;
  } catch (error) {
    console.error('Plan-ready email failed:', error);
    Sentry.captureException(error, { tags: { feature: 'plan_ready_email' } });
    return false;
  }
}
