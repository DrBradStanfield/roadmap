/**
 * US-11 AC17. The browser's off-file entries (a matrix draft, a stored
 * original, an Lp(a) kept answer) may be stored with the erase they were
 * written under: a draft or an original as `{ erase, value }`, a kept answer
 * as `{ id, erase }`. Each reader here takes that shape and the plain one.
 */

/** The value of a stamped entry; any other entry as it is. */
export function entryValue(entry: unknown): unknown {
  return entry && typeof entry === 'object' && 'erase' in entry && 'value' in entry ? entry.value : entry;
}

/** A stored original's data URL: a plain one as it is, a stamped one's value; null when there is none. */
export function documentUrl(raw: string | null): string | null {
  if (raw === null || !raw.startsWith('{')) return raw;
  try {
    const value = entryValue(JSON.parse(raw));
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** A kept answer's row id: a plain id as it is, a stamped answer's id. */
export function answerId(entry: unknown): unknown {
  return entry && typeof entry === 'object' && 'id' in entry ? entry.id : entry;
}
