import { eraseTimeLater } from './merge';
import type { RoadmapFile } from './roadmap-file';

// An erase that leaves the record empty is still a change.
export function eraseOf(file: RoadmapFile): [number, string | null] {
  return [file.meta.eraseEpoch ?? 0, file.meta.erasedAt ?? null];
}

export function eraseIdentityOf(file: RoadmapFile): string {
  return JSON.stringify(eraseOf(file));
}

export function readErase(identity: string): [number, string | null] | null {
  try {
    const value = JSON.parse(identity) as unknown;
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [epoch, at] = value as unknown[];
    return typeof epoch === 'number' && Number.isFinite(epoch) && (at === null || typeof at === 'string') ? [epoch, at] : null;
  } catch {
    return null;
  }
}

// Within an epoch, erase lists can make merge prefer an earlier erasedAt.
// Unreadable `kept` precedes any erase. Unreadable `record` is never later.
export function eraseLater(record: string, kept: string): boolean {
  const [r, k] = [readErase(record), readErase(kept)];
  if (!r) return false;
  if (!k) return true;
  return r[0] !== k[0] ? r[0] > k[0] : eraseTimeLater(r[1] ?? undefined, k[1] ?? undefined);
}

// -1 means the epoch cannot be read.
export function epochOf(identity: string): number {
  try {
    const [epoch] = JSON.parse(identity) as unknown[];
    return typeof epoch === 'number' && Number.isFinite(epoch) ? epoch : -1;
  } catch {
    return -1;
  }
}
