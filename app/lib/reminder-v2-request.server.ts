import * as Sentry from '@sentry/react-router';
import * as z from '../../packages/health-core/src/zod-classic';
import { REMINDER_CATEGORIES } from '../../packages/health-core/src/reminders';
import { SCHEDULE_LABELS } from '../../packages/health-core/src/reminder-schedule';
import { ISO_DATE } from '../../packages/health-core/src/measurement-history';

const CATEGORY_SET = new Set<string>(REMINDER_CATEGORIES);

// A typed enrolment can name someone else's inbox. Free text would let an attacker
// send their own message from our domain.
export const scheduleSchema = z
  .array(
    z
      .object({
        category: z.string().refine((c) => CATEGORY_SET.has(c), 'unknown category'),
        label: z.string().min(1).max(80),
        dueAt: z
          .string()
          .regex(ISO_DATE)
          // An invalid date can break every future send. Date.parse can also normalize
          // an impossible day, leaving the email and calendar link with different dates.
          .refine((d) => {
            const parsed = new Date(d);
            return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d;
          }, 'not a real date'),
      })
      .refine(
        (item) => (SCHEDULE_LABELS[item.category as keyof typeof SCHEDULE_LABELS] ?? []).includes(item.label),
        'unknown label',
      ),
  )
  .max(20);

// Rate-limit key only. Never store it as the address.
// Otherwise one inbox owner has many free keys through aliases.
export function emailLimiterKey(email: string): string {
  const [local = '', domain = ''] = email.toLowerCase().split('@');
  const user = local.split('+')[0];
  if (domain === 'gmail.com' || domain === 'googlemail.com') return `${user.replace(/\./g, '')}@gmail.com`;
  return `${user}@${domain}`;
}

// Google validates the signature. We must check the token was minted for our app.
// The ID token grants no read or write access.
export async function verifyGoogleIdToken(idToken: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) {
      // A 5xx or 429 can block every Google opt-in.
      if (res.status >= 500 || res.status === 429) {
        Sentry.captureMessage('Google tokeninfo failed', { level: 'warning', tags: { feature: 'reminders_v2' }, extra: { status: res.status } });
      }
      return null;
    }
    const claims = (await res.json()) as Record<string, string>;
    const ourClientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
    if (!ourClientId || claims.aud !== ourClientId) return null;
    if (claims.email_verified !== 'true' || !claims.email) return null;
    return claims.email.toLowerCase();
  } catch (error) {
    Sentry.captureException(error, { tags: { feature: 'reminders_v2' } });
    return null;
  }
}
