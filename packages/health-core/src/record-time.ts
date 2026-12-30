import { stableStringify, type SyncStamp } from './roadmap-file';

// The stored calendar day is the slot granularity.
export function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : 0;
}

const pad = (n: number) => String(n).padStart(2, '0');

export const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

// Use the writer's own timezone for today. dayOf on a UTC clock reading can give yesterday.
export function localDay(instant: string | Date): string {
  const d = instant instanceof Date ? instant : new Date(instant);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const MAX_UTC_OFFSET_MS = 14 * 3_600_000;

// A server in UTC cannot know the user's timezone. Its own day can reject a valid local day.
export function latestDayOnEarth(now: string | Date): string {
  const ms = now instanceof Date ? now.getTime() : Date.parse(now);
  return dayOf(new Date(ms + MAX_UTC_OFFSET_MS).toISOString());
}

export function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// QuickJS compares ASCII by code unit. Preserve the host's tie-break on saved rows.
export function compareStored(a: string, b: string): number {
  return typeof Intl === 'undefined' && /^[ -~]*$/.test(a) && /^[ -~]*$/.test(b) ? cmpStr(a, b) : a.localeCompare(b);
}

export type Clock = Required<SyncStamp>;

export function clockOf(stamp: SyncStamp): Clock {
  return { lamport: stamp.lamport ?? 0, updatedAt: stamp.updatedAt };
}

export function timeOf(iso: string | null | undefined): number {
  const t = stampInstant(iso);
  return Number.isNaN(t) ? -Infinity : t;
}

// The lamport only breaks a tie in time. A clock running ahead wins
// until real time passes it or an edit made after seeing it uses laterStamp.
export function cmpClock(a: Clock, b: Clock): number {
  const [ta, tb] = [timeOf(a.updatedAt), timeOf(b.updatedAt)];
  if (ta !== tb) return ta < tb ? -1 : 1;
  return a.lamport === b.lamport ? 0 : a.lamport < b.lamport ? -1 : 1;
}

// Use spelling only to choose which clock to store. Never use it to pick a value.
export function cmpStored(a: Clock, b: Clock): number {
  return cmpClock(a, b) || cmpStr(a.updatedAt, b.updatedAt);
}

export function stampIsNewer(a: SyncStamp, b: SyncStamp): boolean {
  const order = cmpClock(clockOf(a), clockOf(b));
  return order !== 0 ? order > 0 : stableStringify(a) > stableStringify(b);
}

// Only the newest row per key survives, even for duplicates on the same side.
export function mergeByKey<T extends SyncStamp>(
  local: T[],
  remote: T[],
  keyOf: (row: T) => string,
): T[] {
  const map = new Map<string, T>();
  for (const row of [...remote, ...local]) {
    const existing = map.get(keyOf(row));
    if (!existing || stampIsNewer(row, existing)) map.set(keyOf(row), row);
  }
  return [...map.values()].sort((a, b) => cmpStr(keyOf(a), keyOf(b)));
}

// Set the counter one past the replaced stamp too, so the edit beats
// even a value stamped by a clock running ahead.
export function laterStamp(now: string, replaced: string | undefined): string {
  return timeOf(replaced) > timeOf(now) ? (replaced as string) : now;
}

// Postgres's text format allows an hour-only offset after a space.
const STAMP_PARTS = /^(\d{4}-\d{2}-\d{2})(?:(?:[Tt](\d{2}:\d{2}(?::\d{2})?)(?:\.(\d+))?([Zz]|[+-]\d{2}:?\d{2})?)|(?: (\d{2}:\d{2}(?::\d{2})?)(?:\.(\d+))?([Zz]|[+-]\d{2}(?::?\d{2})?)?))?$/;

// A date-time with no zone reads as UTC, never as this machine's local time.
export function stampInstant(iso: unknown): number {
  const m = typeof iso === 'string' ? STAMP_PARTS.exec(iso) : null;
  if (!m) return NaN;
  const [day, time, fraction, zone] = [m[1], m[2] ?? m[5], m[3] ?? m[6], m[4] ?? m[7]];
  // Engines differ on what they roll over. V8 reads February 30 as March 2.
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi, s = 0] = (time ?? '00:00').split(':').map(Number);
  const utc = new Date(Date.UTC(y, mo - 1, d));
  if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== mo - 1 || utc.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return NaN;
  if (time === undefined) return Date.parse(day);
  const offset = !zone || /^[Zz]$/.test(zone) ? 'Z' : `${zone.slice(0, 3)}:${zone.slice(3).replace(':', '') || '00'}`;
  return Date.parse(`${day}T${time}${fraction ? `.${fraction.padEnd(3, '0').slice(0, 3)}` : ''}${offset}`);
}

// For one instant in two spellings, the choice must be the same in either order.
export function latestStamp(a: string, b: string): string {
  const [ta, tb] = [timeOf(a), timeOf(b)];
  return ta !== tb ? (ta > tb ? a : b) : a > b ? a : b;
}
