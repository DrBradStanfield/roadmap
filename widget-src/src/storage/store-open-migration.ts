import type { RecordSession } from '@roadmap/health-core/record-session';
import { bloodTableReport } from '@roadmap/health-core/blood-tests';
import { ROADMAP_FILE_NAME, type StorageAdapter } from '@roadmap/health-core/adapter';

// Counts only for blood_tests_unified.
export type BloodTableReport = ReturnType<typeof bloodTableReport>;

export function tapReads(adapter: StorageAdapter, seen: (body: unknown) => void, each: (body: unknown) => void): StorageAdapter {
  let first = true;
  return new Proxy(adapter, {
    get(target, prop) {
      if (prop === 'read') {
        return async (fileName: string, signal?: AbortSignal) => {
          const result = await target.read(fileName, signal);
          if (fileName !== ROADMAP_FILE_NAME) return result;
          each(result.body);
          if (first) { first = false; seen(result.body); }
          return result;
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function storedRows<T>(body: Record<string, unknown>, key: string): T[] {
  const rows = body[key];
  return Array.isArray(rows) ? rows.filter((row): row is T => typeof row === 'object' && row !== null) : [];
}

// Pass the stored body from this open's first record read, before migration.
// Once saved, the next open has nothing left to move.
export function writeMovedRecord(session: RecordSession, stored: unknown): Promise<BloodTableReport | null> {
    if (typeof stored !== 'object' || stored === null) return Promise.resolve(null);
    const body = stored as Record<string, unknown>;
    const report = bloodTableReport({ measurements: storedRows(body, 'measurements'), labValues: storedRows(body, 'labValues') }, session.file);
    if (!report.moved && !report.folded) return Promise.resolve(null);
    // Save under the erase the open read. No user action starts this save.
    session.edit(() => {}, session.eraseIdentity);
    return session.flush().then(() => report, () => null);
}
