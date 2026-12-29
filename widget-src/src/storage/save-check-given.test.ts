/** @vitest-environment jsdom */
/**
 * US-10 AC6a: the check after a save looks at everything the save was given, on the storages that
 * take an upload without a check (Google Drive, WebDAV with no version tag), through the real adapters.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '@roadmap/health-core/adapter';
import { recordSync, ROADMAP_DOC } from '@roadmap/health-core/roadmap-doc';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { upsertMedication, upsertSupplement } from '@roadmap/health-core/state-edits';
import { SyncManager } from '@roadmap/health-core/sync-manager';
import { FakeDrive } from '../../../ios/engine/cloud.test-helpers';
import { GoogleDriveAdapter } from './drive';
import { WebDavAdapter } from './webdav';

vi.mock('esbuild', () => ({ build: vi.fn() })); // the shared fakes' file loads it for the phone's bundle, and it refuses jsdom

const [BEFORE, NOW] = ['2026-12-01T09:00:00.000Z', '2026-12-01T10:00:00.000Z'];
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** One stored file behind `fetch`. `afterUpload` runs once, as an upload has landed and before its check. */
interface Server { text(): string; put(file: RoadmapFile): void; open(): StorageAdapter; answer(url: string, headers: Record<string, string>, body: string | null, method: string): { status: number; headers?: Record<string, string>; body?: string } }
const STORAGES: Record<string, () => Server> = {
  'Google Drive': () => {
    const drive = Object.assign(new FakeDrive(), { folderMade: true });
    localStorage.setItem('health_roadmap_gdrive_tokens', JSON.stringify({ accessToken: 'token-1', expiresAt: Date.now() + 3_600_000 }));
    return {
      text: () => drive.file!.text, put: (file) => drive.put(file), answer: (...request) => drive.answer(...request),
      open: () => new GoogleDriveAdapter({ clientId: 'synthetic', scope: 's', redirectUri: 'https://example.test/', exchangeUrl: 'https://example.test/exchange' }),
    };
  },
  'WebDAV with no version tag': () => {
    let text = '';
    return {
      text: () => text, put: (file) => { text = JSON.stringify(file); },
      answer: (_url, _headers, body, method) => { if (method === 'PUT') text = body!; return { status: 200, body: method === 'GET' ? text : '' }; },
      open: () => new WebDavAdapter({ url: 'https://synthetic.invalid/dav', username: 'synthetic', password: 'test-token-good' }),
    };
  },
};

function start(storage: string, stored: RoadmapFile) {
  const server = STORAGES[storage]();
  server.put(stored);
  const at = { server, uploads: 0, afterUpload: null as (() => void) | null, file: () => JSON.parse(server.text()) as RoadmapFile,
    save: (file: RoadmapFile) => recordSync(server.open(), 'a', NOW).save(file) };
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const [url, method] = [String(input), init.method ?? 'GET'];
    const answer = server.answer(url, Object.fromEntries(new Headers(init.headers)), init.body == null ? null : await new Response(init.body).text(), method);
    if (method === 'PUT' || method === 'PATCH') {
      at.uploads++;
      const then = at.afterUpload;
      at.afterUpload = null;
      then?.();
    }
    return new Response(answer.body || null, { status: answer.status, headers: answer.headers });
  });
  return at;
}

const seed = (): RoadmapFile => ({
  ...createEmptyFile({ deviceId: 'seed', now: BEFORE }),
  documents: [{ id: 'doc', title: 'Letter', type: 'other', date: null, fileRef: '', contentHash: '', mimeType: '', extractedText: 'text', addedAt: BEFORE }],
  medications: [{ id: 'med', medicationKey: 'statin_escalation', drugName: 'not_yet', doseValue: null, doseUnit: null, updatedAt: BEFORE, lamport: 0 }],
  supplements: [{ id: 'supp', supplementKey: 'creatine', supplementName: 'Creatine', doseValue: 3, doseUnit: 'g', status: 'stopped', startedAt: BEFORE, updatedAt: BEFORE, lamport: 0 }],
  reminderPreferences: [{ category: 'lipids', enabled: true, updatedAt: BEFORE, lamport: 0 }],
});
const later = (file: RoadmapFile): RoadmapFile => ({ ...file, meta: { ...file.meta, updatedAt: NOW } });
/** Each kind: the edit, and what the stored file says about it. */
const KINDS: Record<string, [edit: (file: RoadmapFile) => RoadmapFile, says: (file: RoadmapFile) => unknown, value: unknown]> = {
  'a deleted document': [(f) => later({ ...f, documents: f.documents.map((d) => ({ ...d, deleted: true })) }), (f) => f.documents[0].deleted, true],
  'the "have you tried more" medicine answer': [(f) => upsertMedication(f, { medicationKey: 'statin_escalation', drugName: 'not_tolerated', doseValue: null, doseUnit: null }, NOW).file, (f) => f.medications[0].drugName, 'not_tolerated'],
  // Both doses are of a stopped supplement, so no history row is written: the older checks would see that one missing.
  'a supplement': [(f) => upsertSupplement(f, { supplementKey: 'creatine', supplementName: 'Creatine', doseValue: 5, doseUnit: 'g', status: 'stopped' }, NOW).file, (f) => f.supplements[0].doseValue, 5],
  'a reminder choice': [(f) => later({ ...f, reminderPreferences: [{ category: 'lipids', enabled: false, updatedAt: NOW, lamport: 1 }] }), (f) => f.reminderPreferences[0].enabled, false],
};
/** Another device's upload, built from `from` before this save landed. */
const otherDevice = (from: RoadmapFile, lamport: number): RoadmapFile => ({
  ...clone(from), measurements: [createMeasurement({ id: 'theirs', metricType: 'waist', value: 90, recordedAt: '2026-11-30', createdAt: NOW })], meta: { ...from.meta, updatedAt: NOW, lamport },
});

beforeEach(() => localStorage.clear());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe.each(Object.keys(STORAGES))('the check after a save, %s (US-10 AC6a)', (storage) => {
  describe.each(Object.entries(KINDS))('%s', (_kind, [edit, says, value]) => {
    it('is sent again when another upload replaced it, and both devices keep their change', async () => {
      const at = start(storage, seed());
      at.afterUpload = () => at.server.put(otherDevice(seed(), at.file().meta.lamport));
      const saved = await at.save(edit(seed()));
      expect([at.uploads, saved.attempts]).toEqual([2, 1]);
      expect(says(at.file())).toBe(value);
      expect(at.file().measurements.map((row) => row.id)).toEqual(['theirs']);
    });

    it('costs no second upload when nobody else writes, or when the other device had it', async () => {
      const alone = start(storage, seed());
      expect([(await alone.save(edit(seed()))).attempts, alone.uploads]).toEqual([0, 1]);
      const at = start(storage, seed());
      at.afterUpload = () => at.server.put(otherDevice(at.file(), at.file().meta.lamport + 1));
      expect([(await at.save(edit(seed()))).attempts, at.uploads]).toEqual([0, 1]);
    });
  });

  it.each<[string, (given: RoadmapFile) => RoadmapFile, (landed: RoadmapFile) => RoadmapFile]>([
    // Reading brings a clock ahead of the record back to the record's own.
    ['a clock ahead of the record', (f) => ({ ...f, medications: [{ ...f.medications[0], updatedAt: '2030-01-01T00:00:00.000Z' }] }), (f) => f],
    ['a field a newer app added and changed', (f) => ({ ...f, newField: 1 }), (f) => ({ ...f, newField: 2 })],
    ['lists in another order', (f) => ({ ...f, documents: [...f.documents, { ...f.documents[0], id: 'doc-2' }] }), (f) => ({ ...f, documents: [...f.documents].reverse() })],
  ])('%s is no lost change when the other device had this save', async (_name, given, landed) => {
    const at = start(storage, seed());
    at.afterUpload = () => at.server.put(landed(otherDevice(at.file(), at.file().meta.lamport + 1)));
    expect([(await at.save(given(seed()))).attempts, at.uploads]).toEqual([0, 1]);
  });

  it('a deletion this copy never had is not its change: another device dropping it costs no second upload', async () => {
    const at = start(storage, KINDS['a deleted document'][0](seed()));
    at.afterUpload = () => at.server.put(otherDevice({ ...at.file(), documents: seed().documents }, at.file().meta.lamport + 1));
    expect([(await at.save(KINDS['a reminder choice'][0](seed()))).attempts, at.uploads]).toEqual([0, 1]);
  });

  it('a page that has not read the newer erase count: the order the file keeps its own rows in is no lost change', async () => {
    const row = (id: string, day: string) => createMeasurement({ id, metricType: 'waist', value: 90, recordedAt: day, createdAt: NOW });
    const at = start(storage, { ...createEmptyFile({ deviceId: 'b', now: NOW }), schemaVersion: 2, erasedRows: { fromEpoch: 1, ids: ['doc', 'med', 'supp'] },
      measurements: [row('z', '2026-11-29'), row('a', '2026-11-30')], meta: { ...seed().meta, updatedAt: NOW, eraseEpoch: 1, erasedAt: NOW } });
    at.afterUpload = () => at.server.put({ ...at.file(), meta: { ...at.file().meta, lamport: at.file().meta.lamport + 1 } });
    expect([(await at.save(KINDS['a deleted document'][0](seed()))).attempts, at.uploads]).toEqual([0, 1]);
  });

  it('a document kind with no such check saves as before', async () => {
    const at = start(storage, seed());
    at.afterUpload = () => at.server.put(otherDevice(at.file(), at.file().meta.lamport + 1));
    const saved = await new SyncManager(at.server.open(), 'a', { ...ROADMAP_DOC, holds: undefined }, { now: () => NOW }).save(seed());
    expect([saved.attempts, at.uploads]).toEqual([0, 1]);
  });

  it('a file that reads back as written is never sent again, whatever clocks its history holds', async () => {
    const at = start(storage, seed());
    const row = { id: 'history', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg', updatedAt: '2026-12-01T09:30:00.000Z', lamport: 0 };
    expect([(await at.save({ ...seed(), medicationHistory: [row] })).attempts, at.uploads]).toEqual([0, 1]);
  });

  it('a choice that lost to a device whose clock is behind is sent again', async () => {
    const at = start(storage, seed());
    at.afterUpload = () => at.server.put({ ...seed(), reminderPreferences: [{ ...seed().reminderPreferences[0], lamport: 5 }], meta: { ...seed().meta, lamport: at.file().meta.lamport + 1 } });
    expect([(await at.save(KINDS['a reminder choice'][0](seed()))).attempts, at.uploads, at.file().reminderPreferences[0].enabled]).toEqual([1, 2, false]);
  });

  it('an answer changed while the save runs starts no second upload of this save', async () => {
    const at = start(storage, seed());
    const working = KINDS['a deleted document'][0](seed());
    at.afterUpload = () => { at.server.put(otherDevice(at.file(), at.file().meta.lamport + 1)); Object.assign(working.reminderPreferences[0], { enabled: false, updatedAt: NOW, lamport: 1 }); };
    expect([(await at.save(working)).attempts, at.uploads]).toEqual([0, 1]);
  });

  it('a writer that replaces every upload ends the save after five, and it is not called saved', async () => {
    const at = start(storage, seed());
    const again = () => { at.server.put(otherDevice(seed(), at.file().meta.lamport)); at.afterUpload = again; };
    at.afterUpload = again;
    await expect(at.save(KINDS['a deleted document'][0](seed()))).rejects.toMatchObject({ outcome: 'may-have-landed' });
    expect(at.uploads).toBe(5);
  });
});

it.each<[string, string, (row: { id: string; updatedAt: string; lamport: number }) => Partial<RoadmapFile>]>([
  ['a history row 30 minutes ahead of its copy', '2026-12-01T09:30:00.000Z', (row) => ({ medicationHistory: [{ ...row, medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' }] })],
  ['a history row 30 minutes ahead of every clock', '2026-12-01T10:30:00.000Z', (row) => ({ medicationHistory: [{ ...row, medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' }] })],
  ['a supplement 30 minutes ahead of every clock', '2026-12-01T10:30:00.000Z', (row) => ({ supplements: [{ ...seed().supplements[0], ...row, doseValue: 5 }] })],
  ['a supplement ahead of every clock, in a copy created ahead of them too', '2026-12-01T10:30:00.000Z', (row) => ({ meta: { ...seed().meta, createdAt: '2026-12-01T10:20:00.000Z' }, supplements: [{ ...seed().supplements[0], ...row, doseValue: 5 }] })],
])('two copies in Google Drive: %s is no lost change (US-10 AC6a)', async (_name, updatedAt, rows) => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(NOW) });
  const at = start('Google Drive', seed());
  const { answer } = at.server;
  at.server.answer = (url, ...rest) => {
    vi.setSystemTime(Date.now() + 1000); // each request takes a second, so the check reads later than the save wrote
    if (url.includes('/files/file-2')) return { status: 200, body: url.includes('alt=media') ? JSON.stringify(seed()) : '{"version":"1"}' };
    const one = answer(url, ...rest);
    return one.body === '{"files":[{"id":"file-1"}]}' ? { ...one, body: '{"files":[{"id":"file-1"},{"id":"file-2"}]}' } : one;
  };
  const saved = await at.save({ ...seed(), ...rows({ id: 'row', updatedAt, lamport: 0 }) });
  expect([saved.attempts, at.uploads]).toEqual([0, 1]);
});
