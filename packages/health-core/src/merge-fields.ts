import { stableStringify, type FieldStamped } from './roadmap-file';
import { clockOf, cmpClock, cmpStored, laterStamp, timeOf, type Clock } from './record-time';

export const CLOCK_KEYS: ReadonlySet<string> = new Set(['updatedAt', 'lamport', 'fieldStamps']);

// Strip all trailing quarantine suffixes so repeated merges regroup under the original id.
// #si conversion ids must survive here, or a converted row merges into its parent's group.
export function baseIdOf(id: string): string {
  return id.replace(/(?:#dup-[0-9a-f]{8})+$/, '');
}

// Only own properties count. A hand-edited file may name a field `__proto__`.
function fieldValue(obj: FieldStamped, field: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, field) ? (obj as unknown as Record<string, unknown>)[field] : undefined;
}

// The object's stamp must be at or above every field stamp.
// If it runs ahead, we cannot tell which fields changed. All held or stamped fields take it.
function fieldClock(obj: FieldStamped): (field: string) => Clock | null {
  const own = clockOf(obj);
  const stamps = new Map(Object.entries(obj.fieldStamps ?? {}).map(([field, stamp]) => [field, clockOf(stamp)]));
  let newest: Clock | null = null;
  for (const clock of stamps.values()) if (!newest || cmpClock(clock, newest) > 0) newest = clock;
  const stale = !newest || cmpClock(own, newest) > 0;
  return (field) =>
    (stale ? undefined : stamps.get(field)) ?? (stamps.has(field) || fieldValue(obj, field) !== undefined ? own : null);
}

// An absent, unstamped field was never written. No writer deletes a key.
export const fieldWrittenAt = (obj: FieldStamped, field: string): string | undefined => fieldClock(obj)(field)?.updatedAt;

// True only if `field` was written strictly later than every one of `others`.
// A tie, a missing stamp or an unreadable time gives false.
export function fieldWrittenAfter(obj: FieldStamped, field: string, others: readonly string[]): boolean {
  const at = fieldClock(obj);
  const stamped = (f: string) => Object.prototype.hasOwnProperty.call(obj.fieldStamps ?? {}, f) && timeOf(at(f)?.updatedAt) > -Infinity;
  return [field, ...others].every(stamped) && others.every((f) => cmpClock(at(field)!, at(f)!) > 0);
}

function fieldNames(...objs: FieldStamped[]): string[] {
  const names = new Set(objs.flatMap((obj) => [...Object.keys(obj), ...Object.keys(obj.fieldStamps ?? {})]));
  return [...names].filter((name) => !CLOCK_KEYS.has(name)).sort();
}

// A hand edit can leave clocks tied. Every merge order must pick the same value.
function fieldWins(order: number, local: unknown, remote: unknown): boolean {
  return order > 0 ||
    (order === 0 && local !== remote && (stableStringify(local) ?? '') > (stableStringify(remote) ?? ''));
}

// The object's stamp must be the newest winning field clock.
// A fresh empty record must never overwrite another copy's fields.
export function mergeFields<T extends FieldStamped>(local: T, remote: T): T {
  const localAt = fieldClock(local);
  const remoteAt = fieldClock(remote);
  const values: Array<[string, unknown]> = [];
  const stamps: Array<[string, Clock]> = [];
  let newest: Clock | null = null;
  for (const field of fieldNames(local, remote)) {
    const a = localAt(field);
    const b = remoteAt(field);
    if (!a && !b) continue;
    const l = fieldValue(local, field);
    const r = fieldValue(remote, field);
    const order = !b ? 1 : !a ? -1 : cmpClock(a, b);
    const takeLocal = fieldWins(order, l, r);
    const value = takeLocal ? l : r;
    const clock = order > 0 ? a! : order < 0 ? b! : cmpStored(a!, b!) <= 0 ? a! : b!;
    if (value !== undefined) values.push([field, value]);
    stamps.push([field, clock]);
    if (!newest || cmpStored(clock, newest) > 0) newest = clock;
  }
  const older = cmpStored(clockOf(local), clockOf(remote)) <= 0 ? clockOf(local) : clockOf(remote);
  // Use entries, never assignment. A field named `__proto__` must stay a field.
  return {
    ...Object.fromEntries(values),
    ...(newest ?? older),
    ...(stamps.length > 0 ? { fieldStamps: Object.fromEntries(stamps) } : null),
  } as T;
}

export function fieldsBehind<T extends FieldStamped>(ours: T, stored: T): string[] {
  const ourAt = fieldClock(ours);
  const storedAt = fieldClock(stored);
  return fieldNames(ours).filter((field) => {
    const clock = ourAt(field);
    const kept = storedAt(field);
    return clock !== null && fieldWins(kept ? cmpClock(clock, kept) : 1, fieldValue(ours, field), fieldValue(stored, field));
  });
}

// Pass only the fields that changed. Every field passed takes the new stamp.
// `about`: the fields an answer was given for. Its counter is one above theirs. It is always later in time than the
// answer it replaces, by 1 ms on a clock that is behind, so its counter never has to settle a tie with that one.
export function stampFields<T extends FieldStamped>(obj: T, changes: Partial<T>, now: string, about?: readonly string[]): T {
  const at = fieldClock(obj);
  const kept = fieldNames(obj).flatMap((field): Array<[string, Clock]> => {
    const clock = at(field);
    return clock ? [[field, clock]] : [];
  });
  const clocks = [clockOf(obj), ...kept.map(([, clock]) => clock)];
  const latest = clocks.reduce((time, clock) => laterStamp(time, clock.updatedAt), now);
  const stamp = {
    lamport: 1 + Math.max(...(about ? about.map((f) => at(f)?.lamport ?? 0) : clocks.map((clock) => clock.lamport))),
    updatedAt: about && Object.keys(changes).some((f) => timeOf(at(f)?.updatedAt) >= timeOf(latest))
      ? new Date(timeOf(latest) + 1).toISOString() : latest,
  };
  const fieldStamps = Object.fromEntries([...kept, ...Object.keys(changes).map((field): [string, Clock] => [field, stamp])]);
  return {
    ...obj,
    ...changes,
    ...Object.values(fieldStamps).reduce((a, b) => (cmpClock(a, b) >= 0 ? a : b), stamp),
    fieldStamps,
  };
}

// Stamp each field just past the clock it replaces, not now, so an answer this copy has not read wins the merge.
// Use only after a stampFields write, or the object's stamp could run ahead and count for every field.
export function fillFields<T extends FieldStamped>(obj: T, changes: Partial<T>): T {
  const at = fieldClock(obj);
  const stamps = Object.keys(changes).map((field): [string, Clock] => {
    const was = at(field);
    return [field, was ? { ...was, lamport: was.lamport + 1 } : { lamport: 0, updatedAt: new Date(0).toISOString() }];
  });
  return { ...obj, ...changes, fieldStamps: { ...obj.fieldStamps, ...Object.fromEntries(stamps) } };
}
