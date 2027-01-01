/**
 * US-65 (Brad 2026-11-01): a record holding rows or profile fields this build
 * cannot read still opens. They stay where they are in the file, so every
 * build, older ones included, merges, erases and corrects them as before;
 * only readers skip them. Synthetic values only.
 */
import { describe, it, expect } from 'vitest';
import { ROADMAP_FILE_NAME } from './adapter';
import { buildErasedFile } from './erase';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import { mergeFiles } from './merge';
import { migrateFile, RecordShapeError, SchemaTooNewError } from './migrate';
import { callTool, runToolOverSync } from './mcp-tools';
import { readableView } from './readable-rows';
import { correctValue } from './record-edits';
import { recordSync } from './roadmap-doc';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';

const DAY = '2026-09-01T00:00:00.000Z';
const LATER = '2026-09-05T00:00:00.000Z';
const CTX = { deviceId: 'dev_us65', now: LATER };

const WEIGHT = createMeasurement({ id: 'w1', metricType: 'weight', value: 82, recordedAt: DAY, createdAt: DAY });
/** A newer app's metric: this build has no such metricType. */
const FUTURE = { ...createMeasurement({ id: 'f1', metricType: 'weight', value: 5, recordedAt: DAY, createdAt: DAY }), metricType: 'synthetic_future_metric', extra: { kept: true } };
/** A row whose value is a word. A vital: a blood test moves to labValues on read (US-66 AC2, covered in blood-tests.test.ts). */
const WORDY = { ...createMeasurement({ id: 'v1', metricType: 'waist', value: 1, recordedAt: DAY, createdAt: DAY }), value: 'synthetic' };

function rawRecord(overrides: Record<string, unknown>): Record<string, unknown> {
  const file = createEmptyFile({ deviceId: 'dev_writer', now: DAY }) as unknown as Record<string, unknown>;
  return { ...file, measurements: [WEIGHT], ...overrides };
}

function cloudWith(json: string): { cloud: MemoryCloud; sync: ReturnType<typeof recordSync> } {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json, version: 1 });
  return { cloud, sync: recordSync(new MemoryAdapter(cloud), CTX.deviceId, LATER) };
}

/** The record as stored. Its lists and fields may hold values this build cannot read. */
type StoredRecord = Record<keyof RoadmapFile, unknown> & { measurements: Array<{ id: string }>; profile: Record<string, unknown> };
const stored = (cloud: MemoryCloud): StoredRecord => JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json);
const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();
const read = (raw: unknown) => migrateFile(raw, CTX);

describe('US-65 AC1: an unreadable row stays where it is', () => {
  it('an unknown metric row: the record opens, the row is hidden, and a save leaves it in measurements byte-equal', async () => {
    const { cloud, sync } = cloudWith(JSON.stringify(rawRecord({ measurements: [WEIGHT, FUTURE] })));
    const file = await sync.load();
    expect(ids(readableView(file).file.measurements)).toEqual(['w1']);
    expect(readableView(file).count).toBe(1);

    file.measurements.push(createMeasurement({ id: 'w2', metricType: 'hdl', value: 1.4, recordedAt: LATER, createdAt: LATER }));
    await sync.save(file);
    const kept = stored(cloud).measurements.find((m: { id: string }) => m.id === 'f1');
    expect(JSON.stringify(kept)).toBe(JSON.stringify(FUTURE));
    expect(ids(stored(cloud).measurements)).toEqual(['f1', 'w1', 'w2']);
  });

  it('a wrongly typed value and a string height are hidden from readers and kept in the file', async () => {
    const profile = { updatedAt: DAY, lamport: 3, sex: 'female', heightCm: 'synthetic-tall' };
    const { cloud, sync } = cloudWith(JSON.stringify(rawRecord({ measurements: [WEIGHT, WORDY], profile })));
    const file = await sync.load();
    const view = readableView(file);
    expect(ids(view.file.measurements)).toEqual(['w1']);
    expect(view.file.profile.heightCm).toBeUndefined();
    expect(view.file.profile.sex).toBe('female');
    expect(view.count).toBe(2);
    await sync.save(file);
    expect(stored(cloud).profile.heightCm).toBe('synthetic-tall');
    expect(stored(cloud).measurements.find((m: { id: string }) => m.id === 'v1')).toEqual(WORDY);
  });

  it('a readable record is its own view, and so is a view', () => {
    const file = read(rawRecord({}));
    expect(readableView(file)).toEqual({ file, count: 0 });
    const hidden = readableView(read(rawRecord({ measurements: [WEIGHT, FUTURE] })));
    expect(readableView(hidden.file)).toBe(hidden);
  });

  it('legacy shapes that opened on main stay visible: no status, a null source, null metadata, no createdAt', () => {
    const { status: _s, createdAt: _c, ...bare } = WEIGHT;
    const file = read(rawRecord({
      measurements: [bare, { ...WEIGHT, id: 'w3', source: null }],
      documents: [{ id: 'd1', title: 'Synthetic letter', addedAt: DAY, metadata: null }],
      medications: [{ id: 'm1', medicationKey: 'statin', drugName: 'atorvastatin', updatedAt: DAY }],
    }));
    const view = readableView(file);
    expect(view.count).toBe(0);
    expect(view.file).toBe(file);
  });
});

describe('US-65 AC2, AC4: the view keeps up and counts only what a reader would show', () => {
  const doc = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: 'Synthetic letter', type: 'clinic_letter', date: null, fileRef: '', contentHash: '', mimeType: '', extractedText: '', addedAt: DAY, ...extra });

  it('a document pushed in place shows at once while a hidden document exists', () => {
    const file = read(rawRecord({ documents: [doc('d1', { type: 7 })] }));
    expect(ids(readableView(file).file.documents)).toEqual([]);
    file.documents.push(doc('d2') as never);
    expect(ids(readableView(file).file.documents)).toEqual(['d2']);
  });

  it('a document field a reader renders, of the wrong type, hides it; metadata null does not', () => {
    const file = read(rawRecord({ documents: [doc('d1', { sourceFileName: 3 }), doc('d2', { type: { a: 1 } }), doc('d3', { metadata: null })] }));
    expect(ids(readableView(file).file.documents)).toEqual(['d3']);
  });

  it('a corrected or deleted unreadable row is hidden but not counted', () => {
    const file = read(rawRecord({
      measurements: [WEIGHT, { ...WORDY, status: 'entered-in-error' }],
      documents: [doc('d1', { type: 7, deleted: true })],
    }));
    expect(readableView(file)).toMatchObject({ count: 0 });
    expect(ids(readableView(file).file.measurements)).toEqual(['w1']);
  });

  it('a lab name that is a number opens through the whole load path, and a save keeps it', async () => {
    const lab = { id: 'x1', metricName: 5, value: 1, unit: 'g/L', referenceLow: null, referenceHigh: null, recordedAt: DAY, createdAt: DAY, source: 'manual', status: 'active', correctsId: null };
    const { cloud, sync } = cloudWith(JSON.stringify(rawRecord({ labValues: [lab] })));
    const file = await sync.load();
    expect(readableView(file).file.labValues).toEqual([]);
    expect(callTool('get_plan', {}, { file, now: LATER }).status).not.toBe('invalid-args');
    await sync.save(file);
    expect(stored(cloud).labValues).toEqual([lab]);
  });
});

describe('US-65 AC5: a lab name that is not a string never shares a slot', () => {
  const real = { id: 'a', metricName: 'vitamin_d', value: 80, unit: 'nmol/L', referenceLow: null, referenceHigh: null, recordedAt: DAY, createdAt: DAY, status: 'active', source: 'manual', correctsId: null };
  const arrayName = { ...real, id: 'b', metricName: ['vitamin_d'], value: 30, unit: 'ng/mL', createdAt: LATER };

  it('an array name beside a real row on the same day: the real row stays active, the hidden one unchanged', () => {
    const a = read(rawRecord({ labValues: [real] }));
    const b = read(rawRecord({ labValues: [arrayName] }));
    expect(b.labValues).toEqual([arrayName]); // no `#si` conversion of the hidden row
    for (const merged of [mergeFiles(a, b, CTX), mergeFiles(b, a, CTX)]) {
      const rows = Object.fromEntries(merged.labValues.map((r) => [r.id, r]));
      expect(rows.a.status).toBe('active');
      expect(rows.b).toEqual(arrayName);
      expect(ids(readableView(merged).file.labValues)).toEqual(['a']);
    }
  });

  it('an array name survives a load and a save', async () => {
    const { cloud, sync } = cloudWith(JSON.stringify(rawRecord({ labValues: [arrayName] })));
    await sync.save(await sync.load());
    expect(stored(cloud).labValues).toEqual([arrayName]);
  });
});

describe('US-65 AC1: every build merges, erases and corrects them as before', () => {
  it('a merge of two files each holding unreadable rows keeps both, in either order', () => {
    const a = read(rawRecord({ measurements: [WEIGHT, FUTURE] }));
    const b = read(rawRecord({ measurements: [WORDY] }));
    for (const merged of [mergeFiles(a, b, CTX), mergeFiles(b, a, CTX)]) {
      expect(ids(merged.measurements)).toEqual(['f1', 'v1', 'w1']);
      expect(readableView(merged).count).toBe(2);
    }
  });

  it('an erase lists and removes them, and a stale copy cannot bring them back', () => {
    const before = read(rawRecord({ measurements: [WEIGHT, FUTURE, WORDY] }));
    const erased = buildErasedFile({ stored: before, own: before, device: null, ctx: CTX });
    expect(erased.erasedRows?.ids).toEqual(expect.arrayContaining(['f1', 'v1', 'w1']));
    for (const merged of [mergeFiles(erased, before, CTX), mergeFiles(before, erased, CTX)]) {
      expect(merged.measurements).toEqual([]);
    }
  });

  it('a correction chain whose corrected row is unreadable stays consistent', () => {
    // A wrote 'synthetic' and was corrected by B; the view shows B, and correcting B appends C.
    const a = { ...WORDY, id: 'a', status: 'entered-in-error' };
    const b = createMeasurement({ id: 'b', metricType: 'waist', value: 90, recordedAt: DAY, createdAt: LATER, correctsId: 'a', source: 'manual_correction' });
    const file = read(rawRecord({ measurements: [a, b] }));
    expect(ids(readableView(file).file.measurements)).toEqual(['b']);
    const result = correctValue(file, { id: 'b', newValue: 91, now: LATER });
    if (!result.ok) throw new Error(result.message);
    const rows = Object.fromEntries(result.file.measurements.map((m) => [m.id, m]));
    expect(rows.a).toEqual(a);
    expect(rows.b.status).toBe('entered-in-error');
    expect(result.row.correctsId).toBe('b');
    expect(readableView(result.file).file.measurements.filter((m) => m.status === 'active').map((m) => m.value)).toEqual([91]);
  });
});

describe('US-65 AC3: agents never see them', () => {
  it('read_record and get_plan leave out unreadable rows and profile fields', () => {
    const file = read(rawRecord({ measurements: [WEIGHT, FUTURE, WORDY], profile: { updatedAt: DAY, sex: 'male', birthYear: 1970, heightCm: 'synthetic-tall' } }));
    const out = callTool('read_record', {}, { file, now: LATER });
    if (out.status !== 'ok') throw new Error(out.text);
    expect(out.text).not.toContain('synthetic');
    expect(JSON.stringify(out.data)).not.toContain('synthetic');
    const plan = callTool('get_plan', {}, { file, now: LATER });
    expect(JSON.stringify(plan)).not.toContain('synthetic_future_metric');
  });
});

describe('US-65 AC5: the refusals are unchanged, the file untouched', () => {
  it.each([
    ['not JSON', '{not json', /JSON/],
    ['not an object', '[1, 2]', RecordShapeError],
    ['no schemaVersion', JSON.stringify({ measurements: [] }), RecordShapeError],
    ['a row array that is not a list', JSON.stringify(rawRecord({ measurements: 'synthetic' })), RecordShapeError],
    ['a newer schema', JSON.stringify(rawRecord({ schemaVersion: 99 })), SchemaTooNewError],
  ] as const)('%s', async (_, json, error) => {
    const { cloud, sync } = cloudWith(json);
    await expect(sync.load()).rejects.toThrow(error as never);
    expect(cloud.files.get(ROADMAP_FILE_NAME)!.json).toBe(json);
  });

  it('the newer-version message is the one main shows', () => {
    expect(new SchemaTooNewError(99, 2).message).toContain('Update the app before writing, or your newer data could be lost.');
  });
});

describe('US-65 AC1b: a recommendation snapshot this build cannot read', () => {
  const GOOD = { date: '2026-05-01', suggestions: [] };
  const read = (snapshots: unknown) => migrateFile(JSON.parse(JSON.stringify(rawRecord({ recommendationSnapshots: snapshots }))), CTX);
  const merged = (a: unknown, b: unknown) => mergeFiles(read(a), read(b), CTX).recommendationSnapshots;

  it.each<[string, unknown]>([
    ['no suggestions', { date: '2026-05-01', note: 'kept' }],
    ['suggestions null', { date: '2026-05-01', suggestions: null }],
    ['suggestions a number', { date: '2026-05-01', suggestions: 7 }],
    ['suggestions text', { date: '2026-05-01', suggestions: 'synthetic' }],
    ['suggestions an object', { date: '2026-05-01', suggestions: { length: 9 } }],
    ['no date', { suggestions: [] }],
    ['date null', { date: null }],
    ['date a number', { date: 5, suggestions: [] }],
    ['date a list', { date: ['2026-05-01'], suggestions: [] }],
    ['date an object', { date: { toString: 1 }, suggestions: [] }],
    ['empty object', {}],
  ])('%s: kept as it is, once, whichever copy holds it and in either order', (_name, bad) => {
    const other = { date: '2026-04-01', suggestions: [] };
    for (const [a, b] of [[[bad], [bad]], [[bad, other], [other]], [[other], [bad, other]]]) {
      const out = merged(a, b);
      expect(out.filter((s) => JSON.stringify(s) === JSON.stringify(bad))).toHaveLength(1);
      expect(merged(b, a)).toEqual(out);
      expect(merged(out, out)).toEqual(out);
    }
  });

  it('on a day both copies hold, the readable snapshot stays, even an empty one', () => {
    for (const suggestions of [undefined, null, 7, 'synthetic', { length: 9 }]) {
      const bad = { date: GOOD.date, suggestions };
      expect(merged([bad], [GOOD])).toEqual([GOOD]);
      expect(merged([GOOD], [bad])).toEqual([GOOD]);
    }
    const [a, b] = ['a', 'b'].map((note) => ({ date: GOOD.date, note }));
    expect(merged([a], [b])).toEqual(merged([b], [a]));
  });

  it('entries that are not objects are left out on read, as in every list', () => {
    expect(read([null, 3, 'synthetic', [], GOOD]).recommendationSnapshots).toEqual([GOOD]);
  });

  it('the connector saves a weight, and the entry stays in the file', async () => {
    const bad = { date: '2026-05-01' };
    const { cloud, sync } = cloudWith(JSON.stringify(rawRecord({ recommendationSnapshots: [bad] })));
    const answer = await runToolOverSync(sync, 'add_measurement', { metricType: 'weight', value: 81, recordedAt: '2026-09-05' }, LATER, { latestDay: '2026-09-05' });
    expect(answer).toMatchObject({ isError: false });
    expect(stored(cloud).measurements).toHaveLength(2);
    expect(stored(cloud).recommendationSnapshots).toEqual([bad]);
  });
});
