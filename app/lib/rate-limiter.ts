import * as Sentry from '@sentry/react-router';
import type { IpKey, PlainKey } from './ip-key.server';

export const DAY_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

export const isLive = (expiresAt: number, now: number): boolean => now < expiresAt;

// ~180 bytes per entry (~9 MB full), sized so all limiter maps fit in a 1 GB machine.
export const MAX_TRACKED_KEYS = 50_000;

// The sweep only bounds memory. Each reader must check expiry between sweeps.
export function sweepExpired<V>(map: Map<string, V>, expiresAt: (entry: V) => number, everyMs: number): ReturnType<typeof setInterval> {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of map) if (!isLive(expiresAt(entry), now)) map.delete(key);
  }, everyMs);
  timer.unref?.();
  return timer;
}

// A one-use set must refuse new ids when full of live entries.
// Dropping a live spent id would let it be spent again.
export interface LimitMapOptions { name: string; maxKeys?: number; oneUse?: true; quiet?: true }

// Use one TTL per map and call room before every set so insertion order is expiry order.
// Do not set the key if room returns false.
export function boundedMap<V>(map: Map<string, V>, expiresAt: (entry: V) => number, options: LimitMapOptions) {
  const maxKeys = options.maxKeys ?? MAX_TRACKED_KEYS;
  let warnedAt = -Infinity;
  return (key: string, now: number): boolean => {
    map.delete(key);
    for (const [oldest, entry] of map) {
      if (map.size < maxKeys || isLive(expiresAt(entry), now)) break;
      map.delete(oldest);
    }
    if (map.size < maxKeys) return true;
    if (!options.quiet && now - warnedAt >= HOUR_MS) {
      warnedAt = now;
      // Fixed text and the map's name only. Never log a key, an IP or anyone's count.
      console.error(`In-memory limit map full: ${options.name}`);
      Sentry.captureMessage('In-memory limit map full', { level: 'warning', tags: { feature: 'rate_limit', map: options.name } });
    }
    if (options.oneUse) return false;
    map.delete(map.keys().next().value!);
    return true;
  };
}

const resetAtOf = (entry: { resetAt: number }) => entry.resetAt;

export function createRateLimiter<K extends string = never>(max: number | ((key: K) => number), windowMs: number, cleanupMs: number, options: LimitMapOptions) {
  const limitOf = typeof max === 'number' ? () => max : max;
  const map = new Map<string, { count: number; resetAt: number }>();
  sweepExpired(map, resetAtOf, cleanupMs);
  const room = boundedMap(map, resetAtOf, options);
  return Object.assign(
    (key: K): boolean => {
      const now = Date.now();
      const entry = map.get(key);
      if (!entry || !isLive(entry.resetAt, now)) {
        if (!room(key, now)) return false;
        map.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      entry.count++;
      return entry.count <= limitOf(key);
    },
    { reset: () => map.clear() },
  );
}

export function createQuotaCounter<K extends string = never>(limit: number, windowMs: number, cleanupMs: number, options: LimitMapOptions & { onSpent?: () => void }) {
  const map = new Map<string, { count: number; resetAt: number; spent?: true }>();
  sweepExpired(map, resetAtOf, cleanupMs);
  const room = boundedMap(map, resetAtOf, options);
  const live = (key: K) => {
    const entry = map.get(key);
    return entry && isLive(entry.resetAt, Date.now()) ? entry : null;
  };
  const charge = (key: K, n: number) => {
    if (n > limit) return null;
    let entry = live(key);
    if (!entry) {
      if (!room(key, Date.now())) return null;
      entry = { count: 0, resetAt: Date.now() + windowMs };
      map.set(key, entry);
    }
    if (entry.count + n > limit) return null;
    entry.count += n;
    // A refund can bring the count back here in the same window.
    if (limit - entry.count < 1 && !entry.spent) {
      entry.spent = true;
      options.onSpent?.();
    }
    return entry;
  };
  return {
    reset: () => map.clear(),
    take: (key: K, n: number): boolean => charge(key, n) !== null,
    // The refund is bound to this window. A pending request must never reopen the next one.
    reserve(key: K, n: number): (() => void) | null {
      const entry = charge(key, n);
      return entry && (() => { if (live(key) === entry) entry.count = Math.max(0, entry.count - n); });
    },
    refund(key: K, n: number): void {
      const entry = live(key);
      if (entry) entry.count = Math.max(0, entry.count - n);
    },
    remaining(key: K): number {
      const entry = live(key);
      return Math.max(0, limit - (entry?.count ?? 0));
    },
  };
}

// Two full Inbox checks leave ten of the iPhone key's thirty reads for hand uploads.
export const INBOX_DAILY_LIMIT = 20;
const DEFAULT_DAILY_FILE_CAP = 2000;

// The cap is per machine and per app. It resets on deploy.
export const machineFiles = createQuotaCounter<PlainKey>(dailyFileCap(process.env.AI_DAILY_FILE_CAP), DAY_MS, 30 * 60_000, {
  name: 'machine files per day',
  onSpent: () => reportCapReached('Lab file machine cap reached', 'this machine refuses lab files until its day resets', 'machine files per day'),
});

export function dailyFileCap(raw: string | undefined, warn: (message: string) => void = console.warn): number {
  return envCap('AI_DAILY_FILE_CAP', raw, DEFAULT_DAILY_FILE_CAP, warn);
}

// A NaN cap removes the ceiling because count + n > NaN is always false.
// Whitespace must not coerce to 0 via Number('  '), which would switch the cap off.
export function envCap(name: string, raw: string | undefined, fallback: number, warn: (message: string) => void = console.warn): number {
  if (!raw) return fallback;
  const value = raw.trim() ? Number(raw) : NaN;
  if (Number.isFinite(value) && value >= 0) return value;
  warn(`${name} is not a number of 0 or more, so the default ${fallback} applies.`);
  return fallback;
}

// Both limits are per machine and reset on deploy or when the machine stops.
export const webChatTurns = {
  ip: createQuotaCounter<IpKey>(200, DAY_MS, 30 * 60_000, { name: 'web chat turns per IP' }),
  machine: createQuotaCounter<PlainKey>(envCap('WEB_CHAT_DAILY_CAP', process.env.WEB_CHAT_DAILY_CAP, 10_000), DAY_MS, 30 * 60_000, { name: 'web chat turns per machine' }),
};

export const webChatTurnLeft = (ipBucket: IpKey): boolean =>
  webChatTurns.ip.remaining(ipBucket) >= 1 && webChatTurns.machine.remaining('machine') >= 1;

// Keep these checks synchronous. A refused turn must cost neither quota.
// A refund would restore the count but still start the IP's 24 hours.
export function takeWebChatTurn(ipBucket: IpKey): boolean {
  if (webChatTurns.ip.remaining(ipBucket) < 1) return false;
  if (!webChatTurns.machine.take('machine', 1)) return false;
  if (webChatTurns.machine.remaining('machine') === 0) reportCapReached('Web chat machine cap reached', 'this machine answers web chat with 429 until its day resets', 'web chat turns per machine');
  return webChatTurns.ip.take(ipBucket, 1);
}

// Fixed words only. Never log an IP, a bucket, a file name or a message.
function reportCapReached(title: string, effect: string, map: string): void {
  console.error(`${title}: ${effect}`);
  Sentry.captureMessage(title, { level: 'warning', tags: { feature: 'rate_limit', map } });
}
