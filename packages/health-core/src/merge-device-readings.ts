import { isActive } from './blood-tests';
import { mergeFiles } from './merge';
import { dayOf } from './record-time';
import type { FileMeasurement as Row, RoadmapFile } from './roadmap-file';
import type { SyncContext } from './sync-manager';

// Active rows by metric and day. Both halves of a blood pressure belong to one reading.
function readings(rows: Row[]): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const row of rows.filter(isActive)) {
    const key = `${row.metricType.replace(/^(systolic|diastolic)_bp$/, 'bp')}@${dayOf(row.recordedAt)}`;
    out.set(key, [...(out.get(key) ?? []), row]);
  }
  return out;
}

// Follow corrections back to the first write: the plain merge can pair halves of two readings.
function isOneReading(rows: Row[], all: Row[]): boolean {
  const [a, b = a] = rows.map((row) => {
    for (let old: Row | false | undefined = row, i = 0; old && i < 1000; i++) { // a hand-edited chain can loop
      row = old;
      old = row.source !== 'apple_health' && all.find((r) => r.id === row.correctsId);
    }
    return row;
  });
  return a === b || (a.source === b.source && a.recordedAt === b.recordedAt && Math.abs(Date.parse(a.createdAt) - Date.parse(b.createdAt)) <= 5_000); // typed halves can be stamped a moment apart
}

// An Apple Health reading the cloud has never held (`held`: nor this session seen there) was imported before this device
// read the cloud, so it gives way to a whole reading from another source that day, as on one device.
// Right only when `local` is this device's copy and `cloud` is what it read from the cloud or has just saved there. The result
// may be saved to either side: `copyCloudDown` saves it to the device. Never use it for two cloud copies, or for two copies
// that are both the device's own: neither side alone then shows all the cloud has held, so a reading could wrongly count as
// new and be crossed out.
export function mergeWithCloud(local: RoadmapFile, cloud: RoadmapFile, ctx: SyncContext, held = new Set<string>()): RoadmapFile {
  for (const row of cloud.measurements) held.add(row.id);
  const isNew = (row: Row) => isActive(row) && row.source === 'apple_health' && !held.has(row.id);
  if (!local.measurements.some(isNew)) return mergeFiles(local, cloud, ctx);
  // Ask the merge itself what the day holds without them. A value removed or erased on either copy does not count.
  const without = mergeFiles({ ...local, measurements: local.measurements.filter((row) => !isNew(row)) }, cloud, ctx).measurements;
  const others = readings(without);
  const yields = new Set([...readings(local.measurements)].flatMap(([key, ours]) => {
    const theirs = others.get(key) ?? [];
    return theirs.length === ours.length && theirs.some((r) => r.source !== 'apple_health') && isOneReading(theirs, without) ? ours.filter(isNew) : [];
  }));
  return mergeFiles({ ...local, measurements: local.measurements.map((row) => (yields.has(row) ? { ...row, status: 'entered-in-error' } : row)) }, cloud, ctx);
}
