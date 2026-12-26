import { type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { INBOX_LIMIT, INBOX_LIMIT_TEXT } from '../../packages/health-core/src/upload-failure';
import type { LabImportRequest } from '../../packages/health-core/src/validation';
import { extractOneFile, parseLabRequest, reportLabImportError } from '../lib/lab-extract-one.server';
import { IMPORT_LIMITS } from '../../packages/health-core/src/import-hints';
import { createQuotaCounter, DAY_MS, INBOX_DAILY_LIMIT, machineFiles } from '../lib/rate-limiter';
import { verifyAppProxySignature } from '../lib/local-first-route.server';
import { clientKey, type IpKey } from '../lib/ip-key.server';
import { readBody, SMALL_BODY_CAP } from '../lib/capped-body.server';
import { LAB_BODY_TIME, readLabBody } from '../lib/lab-read-places.server';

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

const refuse = (status: number, error: string, code: object = {}) => Response.json({ success: false, error, ...code }, { status });

// Keep only the parsed request, never the raw body or its text.
async function readUpload(request: Request, ip: IpKey): Promise<{ data: LabImportRequest | null; release?: () => void } | Response> {
  if (daySpent(ip)) {
    // Takes no place, so it answers with the daily limit even when the server is busy.
    const body = await readBody(request, SMALL_BODY_CAP, LAB_BODY_TIME);
    return body instanceof Buffer ? { data: parseLabRequest(body) } : dailyLimit();
  }
  const got = await readLabBody(request, ip, 'lab-import-v2');
  if (got === 'busy') return refuse(429, 'Server busy. Please try again later.', { code: 'busy' });
  // The upload window offers no Try again for too_long, and offers it for a 400.
  if (got === 'too_large') return refuse(422, 'Not read', { errorCode: 'too_long' });
  if (!got) return refuse(400, 'The request did not arrive whole. Please try again.');
  return { data: parseLabRequest(got.body), release: got.release };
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
  let release: (() => void) | undefined;

  try {
    const upload = await readUpload(request, ip);
    if (upload instanceof Response) return upload;
    release = upload.release;
    const { data } = upload;
    if (!data) return refuse(400, 'Invalid request');
    const inbox = data.inbox === true;
    if (!consumeQuota(ip, inbox)) return dailyLimit(inbox);

    // Await here: the place is held until the read ends.
    return await extractOneFile(data, () => ({ remaining: ipQuota.remaining(ip) }));
  } catch (error) {
    reportLabImportError(error);
    return refuse(500, 'Failed to process request');
  } finally {
    release?.();
  }
}
