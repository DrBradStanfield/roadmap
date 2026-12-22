import { stableStringify, type FieldStamped } from './roadmap-file';
import { clockOf, cmpClock, cmpStored, laterStamp, type Clock } from './record-time';

/** The keys of a field-stamped singleton that are its clocks, not its fields. */
export const CLOCK_KEYS: ReadonlySet<string> = new Set(['updatedAt', 'lamport', 'fieldStamps']);

/** A field's value, own properties only: a field named `__proto__` in a
 *  hand-edited file is a field, and one no object holds is undefined. */
function fieldValue(obj: FieldStamped, field: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, field) ? (obj as unknown as Record<string, unknown>)[field] : undefined;
}

/**
 * When each field of a profile or the screening answers was last written, as
 * the merge reads it: a clock, or null for a field nobody has written. It is a
 * pure function of the one object, which is what makes the merge give one
 * answer in any order (US-10 AC6).
 *
 * The stamp invariant: the object's own stamp is at or above every field
 * stamp. `stampFields` keeps it by stamping a write past every clock the
 * object holds; `mergeFields` by taking the newest winning field clock as the
 * result's stamp. Field stamps count while the object's stamp is not past the
 * newest of them. When it runs ahead, a writer that does not stamp fields (an
 * app from before 2026-09-25, or a hand edit under the agent rules) moved it,
 * left the field stamps as it found them, and cannot say which fields it
 * changed. Then, and when there are no field stamps at all, every field the
 * object holds, or has a stamp for, carries the object's stamp. A field it
 * neither holds nor stamps was never written: no writer deletes a key, so an
 * absence says nothing.
 */
function fieldClock(obj: FieldStamped): (field: string) => Clock | null {
  const own = clockOf(obj);
  const stamps = new Map(Object.entries(obj.fieldStamps ?? {}).map(([field, stamp]) => [field, clockOf(stamp)]));
  let newest: Clock | null = null;
  for (const clock of stamps.values()) if (!newest || cmpClock(clock, newest) > 0) newest = clock;
  const stale = !newest || cmpClock(own, newest) > 0;
  return (field) =>
    (stale ? undefined : stamps.get(field)) ?? (stamps.has(field) || fieldValue(obj, field) !== undefined ? own : null);
}

/** When `field` was last written, as the merge reads it (`fieldClock`); undefined for one nobody has written. */
export const fieldWrittenAt = (obj: FieldStamped, field: string): string | undefined => fieldClock(obj)(field)?.updatedAt;

/** The keys a clock is read for: every field the object holds or has stamped. */
function fieldNames(...objs: FieldStamped[]): string[] {
  const names = new Set(objs.flatMap((obj) => [...Object.keys(obj), ...Object.keys(obj.fieldStamps ?? {})]));
  return [...names].filter((name) => !CLOCK_KEYS.has(name)).sort();
}

/** Whether a field's local side wins, given `cmpClock(local, remote)`. A
 *  field never written loses to any write. Tied clocks are one write seen
 *  twice, or a hand edit that moved no clock: the larger value wins, so every
 *  order picks the same one. */
function fieldWins(order: number, local: unknown, remote: unknown): boolean {
  return order > 0 ||
    (order === 0 && local !== remote && (stableStringify(local) ?? '') > (stableStringify(remote) ?? ''));
}

/**
 * Merge a profile or the screening answers field by field (US-10 AC6). Each
 * field takes its newer write, so a copy that changed one field no longer
 * carries its old copy of every other. `fieldStamps` records each field's
 * winning clock and the object's own stamp is the newest of them, so the
 * result reads back exactly as it was merged, and the merge is commutative,
 * associative and idempotent. Two copies from before field stamps merge the
 * same way: the union of their fields, the newer object's value where both
 * hold one, and the result gains `fieldStamps`.
 *
 * An object that holds no field, and stamps none, says nothing. The empty
 * record made for a missing file is one, stamped now; its fresh stamp once
 * beat every field of a copy whose lamport was 0 or absent, and emptied it. Of
 * two such objects the older stamp stays, so a fresh empty record changes
 * nothing.
 */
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
  // Built from entries, never by assignment: a field named `__proto__` in a
  // hand-edited file must stay a field.
  return {
    ...Object.fromEntries(values),
    ...(newest ?? older),
    ...(stamps.length > 0 ? { fieldStamps: Object.fromEntries(stamps) } : null),
  } as T;
}

/**
 * The stamped fields of `ours` that `stored` does not hold: each one where
 * merging `ours` in would change what `stored` keeps (US-10 AC6a). The rule is
 * `mergeFields`' own, so a field another writer stamped later is held.
 */
export function fieldsBehind<T extends FieldStamped>(ours: T, stored: T): string[] {
  const ourAt = fieldClock(ours);
  const storedAt = fieldClock(stored);
  return fieldNames(ours).filter((field) => {
    const clock = ourAt(field);
    const kept = storedAt(field);
    return clock !== null && fieldWins(kept ? cmpClock(clock, kept) : 1, fieldValue(ours, field), fieldValue(stored, field));
  });
}

/**
 * A write to some fields of a profile or the screening answers (US-10 AC6).
 * The fields written take one new stamp, a lamport past every clock the
 * object holds, at `now` or the latest of those clocks if later (AC8); every
 * other field keeps the clock the merge reads for it now, so the object's new
 * stamp is not taken for theirs. Pass only the fields
 * that changed. Returns a new object; the one given is untouched.
 */
export function stampFields<T extends FieldStamped>(obj: T, changes: Partial<T>, now: string): T {
  const at = fieldClock(obj);
  const kept = fieldNames(obj).flatMap((field): Array<[string, Clock]> => {
    const clock = at(field);
    return clock ? [[field, clock]] : [];
  });
  const clocks = [clockOf(obj), ...kept.map(([, clock]) => clock)];
  const stamp = {
    lamport: 1 + Math.max(...clocks.map((clock) => clock.lamport)),
    updatedAt: clocks.reduce((time, clock) => laterStamp(time, clock.updatedAt), now),
  };
  return {
    ...obj,
    ...changes,
    ...stamp,
    fieldStamps: Object.fromEntries([...kept, ...Object.keys(changes).map((field): [string, Clock] => [field, stamp])]),
  };
}
