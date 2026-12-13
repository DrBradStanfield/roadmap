import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyFile, createMeasurement } from '@roadmap/health-core/roadmap-file';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { ERASE_UNREACHABLE, RoadmapStore } from '../storage/roadmap-store';
import { initRoadmapStore, flushRoadmapStore } from './roadmap-data';
import * as data from './roadmap-data';
import { saveTasksToStore } from '../hooks/useLongitudinalSave';
import { getChatHistory } from './chat-history-access';
import { trackProductEvent } from './server-api';
import { refusedLabs, uploadOpen, type PickedReport } from '../testing/upload-save-kit';

/** A lab report's values on one day, saved through the upload's one Save (roadmap-data.ts saveUpload), which counts them. */
const report = (...values: PickedReport['values']): PickedReport => ({ report: 'labs.pdf', reportDate: '2024-06-01', values });

vi.mock('./sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./server-api', async importOriginal => ({
  ...await importOriginal<typeof import('./server-api')>(),
  trackProductEvent: vi.fn(),
}));

// US-03/04/09: the module used by UI callers must work without Vite rewriting
// its identity. The actual store and sync engine persist into a fake cloud.
describe('explicit local-first data path', () => {
  let cloud: MemoryCloud;
  beforeEach(async () => {
    vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockReturnValue(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Health CRUD must not use HTTP')));
    // The page's cloud, remembered as connect.ts does: the erase is this tab's to make (US-11 AC6).
    const keys = new Map([['health_roadmap_backend', 'memory']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => keys.get(k) ?? null,
      setItem: (k: string, v: string) => void keys.set(k, v),
      removeItem: (k: string) => void keys.delete(k),
      key: (i: number) => [...keys.keys()][i] ?? null,
      get length() { return keys.size; },
      clear: () => keys.clear(),
    });
    cloud = new MemoryCloud();
    await initRoadmapStore(new MemoryAdapter(cloud));
  });
  afterEach(async () => {
    await flushRoadmapStore();
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('US-35 AC17 / US-12 AC6 — returns an invalid core row as a refusal, not a retryable error or a duplicate', async () => {
    const result = await data.bulkSaveMeasurements([
      { metricType: 'weight', value: -1, recordedAt: '2026-08-01', source: 'lab_import' },
      { metricType: 'weight', value: 70, recordedAt: '2026-08-01', source: 'lab_import' },
    ], data.getShownErase());
    expect(result.refused).toMatchObject([{ index: 0, metricType: 'weight', reason: 'out-of-range' }]);
    expect(result.errorCount).toBe(0);
    expect(result.skippedDuplicates).toBe(0);
    expect(result.saved.map(row => row.value)).toEqual([70]);
    await flushRoadmapStore();
    const persisted = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json);
    expect(persisted.measurements.map((row: { value: number }) => row.value)).toEqual([70]);
    expect(trackProductEvent).toHaveBeenCalledWith('measurement_refused', { refusal: 'out-of-range' }, 'weight');
    expect(fetch).not.toHaveBeenCalled();
  });

  // US-35 AC17 · the usage signal: why a core value was refused, in closed
  // words. The number is the one thing the counter may never hold; a metric
  // off METRIC_TYPES is free text; and an out-of-range row names no metric,
  // since that would say this visitor's value is past a bound (Brad 2026-10-20).
  it('US-35 AC17 — counts each refused value by refusal word, naming the metric only for an invalid value', async () => {
    vi.mocked(trackProductEvent).mockClear();
    await data.bulkSaveMeasurements([
      { metricType: 'weight', value: 987.65, recordedAt: '2026-08-01', source: 'lab_import' },
      { metricType: 'psa', value: 10001, recordedAt: '2026-08-01', source: 'lab_import' },
      { metricType: 'ldl', value: NaN, recordedAt: '2026-08-01', source: 'lab_import' },
      { metricType: 'LDL 4.2', value: 4.2, recordedAt: '2026-08-01', source: 'lab_import' },
    ], data.getShownErase());
    // An out-of-range metric is the tab's throttle key (third argument), never metadata (Codex R1).
    expect(vi.mocked(trackProductEvent).mock.calls).toEqual([
      ['measurement_refused', { refusal: 'out-of-range' }, 'weight'],
      ['measurement_refused', { refusal: 'out-of-range' }, 'psa'],
      ['measurement_refused', { metric: 'ldl', refusal: 'invalid-value' }],
      ['measurement_refused', { refusal: 'unknown-metric' }],
    ]);
    expect(JSON.stringify(vi.mocked(trackProductEvent).mock.calls.map(call => call[1]))).not.toMatch(/987|10001|4\.2|NaN|weight|psa/);
  });

  it('saves and corrects a dated measurement through the imported API', async () => {
    const added = await data.addMeasurement('ldl', 4.2, '2026-08-01', data.getShownErase());
    expect(added.status).toBe('inserted');
    if (added.status !== 'inserted') throw new Error('measurement was not saved');
    expect(await data.correctValue(added.row.id, 3.1, data.getShownErase())).toBe('ok');
    await flushRoadmapStore();
    const persisted = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json);
    expect(persisted.labValues).toHaveLength(2); // a blood test is a core lab row (US-66)
    expect(persisted.labValues.find((row: { id: string }) => row.id === added.row.id).status).toBe('entered-in-error');
    expect((await data.loadLatestMeasurements())?.previousMeasurements).toMatchObject([{ value: 3.1 }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('persists profile and screening changes without a retired server endpoint', async () => {
    await data.saveChangedMeasurements({ sex: 'female', heightCm: 170 }, {}, data.getShownErase());
    await data.saveScreening('breast_last_date', '2026-07-01', data.getShownErase());
    await flushRoadmapStore();
    const persisted = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json);
    expect(persisted.profile).toMatchObject({ sex: 'female', heightCm: 170 });
    expect(persisted.screenings.breastLastDate).toBe('2026-07-01');
    expect(fetch).not.toHaveBeenCalled();
  });
  // US-11 · the erase has to reach chat-history.json, which the record erase
  // never touches. It goes through the getChatHistory() singleton so an open
  // chat panel's instance is the one tombstoned, and it runs BEFORE the record
  // erase (in local mode the record erase then removes the named-file keys).
  it('tombstones chat history when the user deletes all their data', async () => {
    const chat = await getChatHistory();
    expect(chat).not.toBeNull();
    await chat!.recordExchange({ conversationId: 'c1', isNew: true, userText: 'my ldl is 3.2', assistantText: 'ok' });

    expect(await data.deleteUserData()).toEqual({ success: true, chat: 'erased' });

    expect(chat!.listConversations()).toEqual([]);
    const persisted = cloud.files.get('chat-history.json')!.json;
    expect(JSON.parse(persisted).conversations[0].deleted).toBe(true);
    expect(persisted).not.toMatch(/ldl/);
  });

  // The failure is swallowed on purpose, but it must be REPORTED: the caller
  // picks the post-erase alert from this flag, and claiming the chat history
  // is deleted when the write failed is the overclaim this pins shut.
  it('erases the record even when the chat-history write fails, and says so', async () => {
    const chat = await getChatHistory();
    await chat!.recordExchange({ conversationId: 'c1', isNew: true, userText: 'hello', assistantText: 'ok' });
    vi.spyOn(chat!, 'eraseAll').mockRejectedValue(new Error('cloud unreachable'));

    expect(await data.deleteUserData()).toEqual({ success: true, chat: 'unreached' });
    expect(JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json).meta.eraseEpoch).toBe(1);
  });

  // US-17 AC1b: the reminder teardown's prepare runs inside the erase, because
  // its token dies with the file (its commit follows the write, US-11 AC4c).
  // When the hook throws, the erase still goes ahead; the failure goes to
  // Sentry only (Brad, 2026-10-15).
  it('erases the record even when the reminder teardown fails', async () => {
    data.setPreEraseHook(async () => { throw new Error('Reminder row delete failed (500).'); });
    try {
      expect(await data.deleteUserData()).toEqual({ success: true, chat: 'erased' });
      expect(JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json).meta.eraseEpoch).toBe(1);
    } finally {
      data.setPreEraseHook(async () => null);
    }
  });

  // US-09 AC23: an erase that cannot read the record cannot list what it
  // removes, so it refuses before the two irreversible steps run.
  it('US-09 AC23: a failed cloud read refuses before the reminders hook and the chat erase', async () => {
    const chat = await getChatHistory();
    await chat!.recordExchange({ conversationId: 'c1', isNew: true, userText: 'hello', assistantText: 'ok' });
    const eraseAll = vi.spyOn(chat!, 'eraseAll');
    const hook = vi.fn(async () => null);
    data.setPreEraseHook(hook);
    vi.spyOn(MemoryAdapter.prototype, 'read').mockRejectedValueOnce(new Error('cloud unreachable'));
    try {
      expect(await data.deleteUserData()).toEqual({ success: false, error: ERASE_UNREACHABLE, reason: 'unreachable', chat: null });
      expect(hook).not.toHaveBeenCalled();
      expect(eraseAll).not.toHaveBeenCalled();
      expect(chat!.listConversations()).toHaveLength(1);
    } finally {
      data.setPreEraseHook(async () => null);
    }
  });

  // US-21 phase 3 · the usage signal. A refused unit is the only way to learn
  // which spelling to teach the catalogue next, and the counter must carry the
  // key and the spelling ALONE — the value is the one thing it may never hold.
  it('counts a refused lab unit with the catalogue key and the spelling, never the value', async () => {
    vi.mocked(trackProductEvent).mockClear();

    const result = await uploadOpen([report(
      { name: 'ferritin', value: 80, unit: 'mg/dL' },
      { name: 'sodium', value: 140, unit: 'mEq/L' },
    )]);

    expect(result).toMatchObject({ ok: true, outcome: { values: 1 } });
    expect(trackProductEvent).toHaveBeenCalledTimes(1);
    expect(trackProductEvent).toHaveBeenCalledWith('lab_unit_refused', { key: 'ferritin', unit: 'mg/dL' });
  });

  // Review N2 on PR 641: the one lab add counts a refused spelling as the bulk save does.
  it('counts a refused lab unit from the one lab add too, key and spelling only', async () => {
    vi.mocked(trackProductEvent).mockClear();
    const result = await data.addLabValue({ metricName: 'ferritin', unit: 'mg/dL', value: 80, day: '2024-06-01' }, data.getShownErase());
    expect(result).toMatchObject({ ok: false, reason: 'unknown-unit' });
    expect(trackProductEvent).toHaveBeenCalledTimes(1);
    expect(trackProductEvent).toHaveBeenCalledWith('lab_unit_refused', { key: 'ferritin', unit: 'mg/dL' });
  });

  // US-21 AC15 · the signal is a spelling to teach the catalogue: a count
  // refused for its NUMBER under a spelling the test takes is not one.
  it('US-21 AC15 — does not count a refusal under a spelling the test takes', async () => {
    vi.mocked(trackProductEvent).mockClear();

    const picked = [report(
      { name: 'Neutrophils', value: 2.4, unit: 'cells/uL' },
      { name: 'Platelets', value: 250000, unit: 'cells/µL', referenceLow: 150, referenceHigh: 400 },
      // A spelling the test does not take is counted (Lymphocytes in % was this example until US-21 AC28 stored it).
      { name: 'Ferritin', value: 180, unit: 'pmol/L' },
    )];
    const refused = await refusedLabs(data.recordFileSync()!, picked);
    await uploadOpen(picked);

    expect(refused.map((r) => r.key)).toEqual(['neutrophils', 'platelets', 'ferritin']);
    expect(trackProductEvent).toHaveBeenCalledTimes(1);
    expect(trackProductEvent).toHaveBeenCalledWith('lab_unit_refused', { key: 'ferritin', unit: 'pmol/L' });
  });

  // US-21 AC11, AC22 · product-health W43: a blank unit and an untrusted
  // spelling both reached the counter as a key alone, so a blank could not be
  // told apart. A blank is now its own closed word; a bracketed power of ten
  // the catalogue still refuses (RBC in ×10³) keeps its spelling.
  it('US-21 AC22 — counts a blank unit as (blank) and keeps a bracketed power of ten', async () => {
    vi.mocked(trackProductEvent).mockClear();

    await uploadOpen([report(
      { name: 'WBC', value: 6.2, unit: '' },
      { name: 'Platelets', value: 250, unit: '  ' },
      { name: 'RBC', value: 4.8, unit: 'x10(3)/uL' },
      { name: 'Neutrophils', value: 3.1, unit: '-' },
    )]);

    expect(vi.mocked(trackProductEvent).mock.calls.map((call) => call[1])).toEqual([
      { key: 'wbc', unit: '(blank)' },
      { key: 'platelets', unit: '(blank)' },
      { key: 'rbc', unit: 'x10(3)/uL' },
      { key: 'neutrophils' },
    ]);
  });

  // US-21 phase 3, AC11 · a unit that holds a number a value could arrive as never
  // leaves the browser: the server would drop it, but it must not be sent. The
  // refusal is still counted, under its key alone.
  it('does not send a refused unit that holds a value', async () => {
    vi.mocked(trackProductEvent).mockClear();

    await uploadOpen([report({ name: 'ferritin', value: 80, unit: '80 mg/dL' })]);

    expect(trackProductEvent).toHaveBeenCalledTimes(1);
    expect(trackProductEvent).toHaveBeenCalledWith('lab_unit_refused', { key: 'ferritin' });
  });

  // US-07 AC11 · the usage signal: a waist or a whole blood pressure was ADDED,
  // named by its measure alone (Brad 2026-11-02). Never the value, never
  // another metric; not a correction, a refused number or a lone half.
  describe('US-07 AC11 — measurement_added counts what was added', () => {
    const added = () => vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'measurement_added');
    beforeEach(() => vi.mocked(trackProductEvent).mockClear());

    it('one row at a time: a waist; half a blood pressure is refused alone and counts nothing (US-02 AC16)', async () => {
      await data.addMeasurement('weight', 80, '2026-08-01', data.getShownErase());
      expect(added()).toEqual([]);
      await data.addMeasurement('waist', 90, '2026-08-01', data.getShownErase());
      expect(added()).toEqual([['measurement_added', { measure: 'waist' }]]);
      vi.mocked(trackProductEvent).mockClear();
      expect((await data.addMeasurement('systolic_bp', 120, '2026-08-01', data.getShownErase())).status).toBe('invalid');
      expect(added()).toEqual([]);
      await data.addMeasurement('waist', 91, '2026-08-01', data.getShownErase()); // the slot is taken: nothing added
      expect(added()).toEqual([]);
    });

    // US-02 AC16: a new reading from a grid is one batch of both halves; a caller that counts its own rows
    // (`counted` false, US-74 review C8) still counts nothing here.
    it('a grid\'s new blood pressure counts once; with counted false, not at all', async () => {
      const task = (date: string) => ({ date, values: { systolic_bp: 120, diastolic_bp: 80 }, expected: {}, unit: 'si' as const });
      expect((await saveTasksToStore([task('2026-08-05')], data.getShownErase(), data.correctValue)).size).toBe(0);
      expect(added()).toEqual([['measurement_added', { measure: 'blood_pressure' }]]);
      vi.mocked(trackProductEvent).mockClear();
      expect((await saveTasksToStore([task('2026-08-06')], data.getShownErase(), data.correctValue, false)).size).toBe(0);
      expect(added()).toEqual([]);
    });

    it('an upload: a pair counts, a lone systolic and a correction do not', async () => {
      const [waist] = (await data.bulkSaveMeasurements([{ metricType: 'waist', value: 90, recordedAt: '2026-08-01', source: 'lab_import' }], data.getShownErase())).saved;
      vi.mocked(trackProductEvent).mockClear();
      await data.bulkSaveMeasurements([
        { metricType: 'systolic_bp', value: 125, recordedAt: '2026-08-02', source: 'lab_import' },
        { metricType: 'waist', value: 92, recordedAt: '2026-08-01', source: 'lab_import', correctsId: waist.id },
      ], data.getShownErase());
      expect(added()).toEqual([]);
      await data.bulkSaveMeasurements([
        { metricType: 'systolic_bp', value: 120, recordedAt: '2026-08-03', source: 'lab_import' },
        { metricType: 'diastolic_bp', value: 80, recordedAt: '2026-08-03', source: 'lab_import' },
        { metricType: 'ldl', value: 3, recordedAt: '2026-08-03', source: 'lab_import' },
      ], data.getShownErase());
      expect(added()).toEqual([['measurement_added', { measure: 'blood_pressure' }]]);
    });

    // The profile save writes one row per field, so a blood pressure half there is refused alone (US-02 AC16); no
    // production caller sends one (the profile's fields are PREFILL_FIELDS).
    it('the first-time fields: a refused half or a taken waist counts nothing', async () => {
      await data.saveChangedMeasurements({ heightCm: 178, systolicBp: 80, diastolicBp: 120 }, { heightCm: 178 }, data.getShownErase());
      expect(added()).toEqual([]);
      await data.addMeasurement('waist', 90, undefined, data.getShownErase()); // today
      vi.mocked(trackProductEvent).mockClear();
      await data.saveChangedMeasurements({ heightCm: 178, waistCm: 91, diastolicBp: 70 }, { heightCm: 178 }, data.getShownErase());
      expect(added()).toEqual([]);
    });
  });
});

// US-66 AC13: the page that moves a record into one blood-test table counts it, once, by counts only.
describe('blood_tests_unified', () => {
  beforeEach(() => {
    vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockReturnValue(() => {});
  });
  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  async function oldShapeCloud(): Promise<MemoryCloud> {
    const cloud = new MemoryCloud();
    const file = createEmptyFile({ deviceId: 'old_app', now: '2026-11-01T00:00:00.000Z' });
    file.measurements.push(createMeasurement({ id: 'ldl1', metricType: 'ldl', value: 4.2, recordedAt: '2026-08-01T00:00:00.000Z', createdAt: '2026-08-01T00:00:00.000Z' }));
    await new MemoryAdapter(cloud).write(ROADMAP_FILE_NAME, file, null);
    return cloud;
  }
  const unified = () => vi.mocked(trackProductEvent).mock.calls.filter(call => call[0] === 'blood_tests_unified');

  it('is sent once the moved record is written, with counts and nothing else', async () => {
    const cloud = await oldShapeCloud();
    await initRoadmapStore(new MemoryAdapter(cloud));
    await vi.waitFor(() => expect(unified()).toEqual([['blood_tests_unified', { moved: 1, folded: 0, keptApart: 0 }]]));
    expect(JSON.stringify(unified())).not.toMatch(/4\.2|ldl/);
  });

  it('is not sent by the next open, which has nothing to move', async () => {
    const cloud = await oldShapeCloud();
    await initRoadmapStore(new MemoryAdapter(cloud));
    await vi.waitFor(() => expect(unified()).toHaveLength(1));
    vi.mocked(trackProductEvent).mockClear();
    await initRoadmapStore(new MemoryAdapter(cloud));
    await flushRoadmapStore();
    expect(unified()).toEqual([]);
  });
});
