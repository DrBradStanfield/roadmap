// reminderOptIn holds the newest row overall. tokens holds the newest row of every other token.
// Strip tokens for every comparison, including the content tie-break.
import { mergeByKey, stampIsNewer } from './record-time';
import { stableStringify, type FileReminderOptIn, type ReminderTokenRow, type RoadmapFile } from './roadmap-file';

export function ownRow<T extends object>(row: T): Omit<T, 'tokens'> {
  const { tokens: _tokens, ...own } = row as T & { tokens?: unknown };
  return own;
}

const newer = (a: ReminderTokenRow, b: ReminderTokenRow) => (stampIsNewer(b, a) ? b : a);

// Use an empty string for a missing or non-string address so a nested row survives migration.
function canonical(row: FileReminderOptIn | ReminderTokenRow): ReminderTokenRow {
  const own = ownRow(row as FileReminderOptIn);
  return typeof own.email === 'string' ? own : { ...own, email: '' };
}

// An empty or non-string token marks an erase.
export function rowsOf(optIn: FileReminderOptIn | undefined): ReminderTokenRow[] {
  if (!optIn) return [];
  const rows = [optIn, ...(Array.isArray(optIn.tokens) ? optIn.tokens : [])]
    .filter((row) => typeof row?.token === 'string' && row.token !== '')
    .map(canonical);
  return mergeByKey(rows, [], (row) => row.token);
}

// Merge only at equal epochs. A superseded erase marker is dropped.
export function mergeOptIn(local: FileReminderOptIn | undefined, remote: FileReminderOptIn | undefined): FileReminderOptIn | undefined {
  if (!local && !remote) return undefined;
  const rows = mergeByKey(rowsOf(local), rowsOf(remote), (row) => row.token);
  // An exact tie keeps the remote row.
  const stored = [remote, local].flatMap((o) => (o ? [canonical(o)] : [])).concat(rows).reduce(newer);
  const tokens = rows.filter((row) => row.token !== stored.token);
  return tokens.length > 0 ? { ...stored, tokens } : stored;
}

// Include both the copy that took the erase and the copy in hand.
// An active token that survived the erase is live consent. Never cancel it.
export function toCancel(observed: FileReminderOptIn | undefined, standing: (FileReminderOptIn | undefined)[]): ReminderTokenRow[] {
  const live = new Set(standing.flatMap(rowsOf).filter((row) => row.status === 'active').map((row) => row.token));
  return rowsOf(observed).filter((row) => row.status !== 'cancelled' && !live.has(row.token));
}

// True when a re-read lost an opt-in row this save wrote.
export function optInBehind(ours: FileReminderOptIn | undefined, theirs: FileReminderOptIn | undefined): boolean {
  return ours !== undefined && stableStringify(mergeOptIn(ours, theirs)) !== stableStringify(mergeOptIn(theirs, undefined));
}

export function shownOptIn(file: Pick<RoadmapFile, 'reminderOptIn'>): ReminderTokenRow | undefined {
  const active = rowsOf(file.reminderOptIn).filter((row) => row.status === 'active');
  if (active.length > 0) return active.reduce(newer);
  return file.reminderOptIn && ownRow(file.reminderOptIn);
}

export const addressKey = (email: string): string => email.trim().toLowerCase();

// The shown address comes first. A row without an address still counts as on.
export function activeAddresses(file: Pick<RoadmapFile, 'reminderOptIn'>): string[] {
  const shown = shownOptIn(file);
  const active = rowsOf(file.reminderOptIn).filter((row) => row.status === 'active' && row.token !== shown?.token);
  const seen = new Set<string>();
  return [...(shown?.status === 'active' ? [shown] : []), ...active].flatMap(({ email }) => {
    if (typeof email !== 'string' || email.trim() === '') return [];
    const key = addressKey(email);
    if (seen.has(key)) return [];
    seen.add(key);
    return [email];
  });
}
