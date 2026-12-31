import { eraseOf } from './erase-identity';
import { countedScreenings } from './file-inputs';
import { CLOCK_KEYS } from './merge-fields';
import { activeAddresses, addressKey, shownOptIn } from './reminder-rows';
import { stableStringify, type RoadmapFile } from './roadmap-file';

// A merge rebuilds objects. Reordered keys alone must not count as a change.
export function contentOf(file: RoadmapFile): string {
  const { meta: _clocks, ...rest } = file;
  return stableStringify([eraseOf(file), rest]);
}

/** Use only for announcements. Accept merges by `contentOf` or a clock-only lead can be lost,
 *  leaving the profile lamport behind the cloud's and losing the next profile edit. */
export function visibleContentOf(file: RoadmapFile): string {
  const { meta: _clocks, erasedRows: _list, schemaVersion: _version, reminderOptIn, ...rest } = file;
  // The erase list and version alone are bookkeeping. The erase itself drops chat banners.
  const seen: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    seen[key] = Array.isArray(value) ? value.map((row) => stableStringify(row, CLOCK_KEYS)).sort() : value;
  }
  // Whether an answer counts is decided by its clocks, which are left out below.
  seen.counted = countedScreenings(file.screenings, file.screeningHistory);
  // Only the shown row and active addresses are visible in the reminders control.
  if (reminderOptIn) seen.reminderOptIn = { shown: shownOptIn(file), addresses: activeAddresses(file).map(addressKey).sort() };
  return stableStringify([eraseOf(file), seen], CLOCK_KEYS);
}
