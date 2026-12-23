import { type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { INBOX_LIMIT, INBOX_LIMIT_TEXT } from '../../packages/health-core/src/upload-failure';
import { labImportRequestSchema } from '../../packages/health-core/src/validation';
import { extractOneFile, reportLabImportError } from '../lib/lab-extract-one.server';
import { IMPORT_LIMITS } from '../../packages/health-core/src/import-hints';
import { createQuotaCounter, DAY_MS, INBOX_DAILY_LIMIT, machineFiles } from '../lib/rate-limiter';
import { BODY_TOO_LARGE, parseSimpleRequestJson, verifyAppProxySignature } from '../lib/local-first-route.server';
import { clientKey, type IpKey } from '../lib/ip-key.server';
import { SMALL_BODY_CAP } from '../lib/capped-body.server';

// Require Shopify's proxy signature because an Origin header is forgeable.
// Never store the extracted text or images here.

const PER_IP_DAILY_LIMIT = IMPORT_LIMITS.websiteFiles;

const ipQuota = createQuotaCounter<IpKey>(PER_IP_DAILY_LIMIT, DAY_MS, 30 * 60_000, { name: 'lab upload files per IP' });

const inboxQuota = createQuotaCounter<IpKey>(INBOX_DAILY_LIMIT, DAY_MS, 30 * 60_000, { name: 'Inbox files per IP' });

// Keep both checks synchronous. A file the machine refuses must never start the IP's clock.
// A refund would hand back the count but not the clock.
function consumeQuota(ip: IpKey, inbox: boolean): boolean {
  if (inbox && (ipQuota.remaining(ip) < 2 || machineFiles.remaining('machine') < 2 || !inboxQuota.take(ip, 1))) return false;
  if (ipQuota.remaining(ip) < 1) return false;
  if (!machineFiles.take('machine', 1)) return false;
  return ipQuota.take(ip, 1);
}

// The 429 code distinguishes the daily limit from a busy server.
const dailyLimit = (inbox = false) => Response.json(
  { success: false, error: inbox ? INBOX_LIMIT_TEXT : 'Daily upload limit reached. You can upload more tomorrow.', code: inbox ? INBOX_LIMIT : 'daily_limit' },
  { status: 429 },
);

const daySpent = (ip: IpKey) => ipQuota.remaining(ip) === 0 || machineFiles.remaining('machine') === 0;
function bodyLimit(ip: IpKey): { cap: number; tooLarge: () => Response } {
  if (daySpent(ip)) return { cap: SMALL_BODY_CAP, tooLarge: dailyLimit };
  return { cap: 200 * 1024 * 1024, tooLarge: () => Response.json({ success: false, error: 'Request too large' }, { status: 413 }) };
}

export async function loader({ request }: LoaderFunctionArgs) {
  if (!verifyAppProxySignature(request)) {
    return Response.json({ error: 'Forbidden' }, { status: 403 });
  }
  const ip = clientKey(request, 'shopify');
  return Response.json({ allowed: !daySpent(ip), remaining: ipQuota.remaining(ip) });
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== 'POST') return Response.json({ success: false, error: 'POST only' }, { status: 405 });
  if (!verifyAppProxySignature(request)) {
    return Response.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }
  const ip = clientKey(request, 'shopify');
  const limit = bodyLimit(ip);

  try {
    const body = await parseSimpleRequestJson(request, limit.cap);
    if (body === BODY_TOO_LARGE) return limit.tooLarge();

    const validation = labImportRequestSchema.safeParse(body);
    if (!validation.success) {
      return Response.json({ success: false, error: 'Invalid request' }, { status: 400 });
    }
    const inbox = validation.data.inbox === true;
    if (!consumeQuota(ip, inbox)) return dailyLimit(inbox);

    return extractOneFile(validation.data, () => ({ remaining: ipQuota.remaining(ip) }));
  } catch (error) {
    reportLabImportError(error);
    return Response.json({ success: false, error: 'Failed to process request' }, { status: 500 });
  }
}
