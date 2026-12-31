import * as z from '../../packages/health-core/src/zod-classic';
import { readCapped } from './capped-body.server';
import { serialKey } from './android-attest.server';
import { DAY_MS } from './rate-limiter';

const list = z.object({
  entries: z.record(z.string().regex(/^[a-f0-9]+(?::[a-f0-9]+)*$/i), z.object({ status: z.string().min(1) })),
});

// Google lets its caches serve one copy for a day.
const MAX_AGE_MS = 2 * DAY_MS;

async function download() {
  const response = await fetch('https://android.googleapis.com/attestation/status', {
    redirect: 'error', signal: AbortSignal.timeout(5000), cache: 'no-store',
  });
  if (response.status !== 200) throw new Error('status');
  const { entries } = list.parse(JSON.parse(await readCapped(response, 4 * 1024 * 1024)));
  const keys = Object.keys(entries);
  if (!keys.length || keys.length > 100_000) throw new Error('status');
  const age = Number(response.headers.get('age') ?? 0);
  if (!Number.isFinite(age) || age < 0) throw new Error('status');
  const now = Date.now();
  return { blocked: new Set(keys.map(serialKey)), read: now, issued: now - age * 1000 };
}

export function statusCache() {
  let cached: Awaited<ReturnType<typeof download>> | undefined;
  let pending: ReturnType<typeof download> | undefined;
  let retry = 0;
  const within = (at: number, ms: number) => Date.now() >= at && Date.now() - at < ms;
  return async () => {
    if (!cached || !within(cached.read, DAY_MS / 24) || !within(cached.issued, MAX_AGE_MS)) {
      if (!pending && Date.now() >= retry) {
        retry = Date.now() + 30_000;
        pending = download().finally(() => { pending = undefined; });
      }
      try {
        const next = await pending;
        // An older copy never replaces a newer one. It still counts as read, since Google's caches differ.
        if (next) cached = cached && cached.issued > next.issued ? { ...cached, read: next.read } : next;
      } catch { /* An earlier list serves until it is too old. */ }
    }
    if (!cached || !within(cached.issued, MAX_AGE_MS)) throw new Error('status');
    return cached.blocked;
  };
}

export const androidStatus = statusCache();
