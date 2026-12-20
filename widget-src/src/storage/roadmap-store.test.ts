import { medicationChanges } from '@roadmap/health-core/medication-annotations';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { localDay } from '@roadmap/health-core/merge';
import { measurementsToInputs } from '@roadmap/health-core/mappings';
import { RoadmapStore } from './roadmap-store';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { toOldShape } from '@roadmap/health-core/blood-tests';

/** The file as it landed in the (simulated) cloud after a flush. */
function readCloudFile(cloud: MemoryCloud): RoadmapFile {
  return JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
}

describe('RoadmapStore — reportEmailCaptured lead flag', () => {
  it('defaults false, sets true, and persists across a reload (returning user)', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    expect(store.getReportEmailCaptured()).toBe(false);

    store.markReportEmailCaptured(store.shownErase);
    expect(store.getReportEmailCaptured()).toBe(true);
    await store.flush();

    // A fresh store over the SAME cloud = the user returning / a second device.
    // The flag must survive the persist → reload → migrate round-trip.
    const reloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    expect(reloaded.getReportEmailCaptured()).toBe(true);
  });

  it('is idempotent — marking twice stays true and does not throw', async () => {
    const store = await RoadmapStore.create(new MemoryAdapter());
    store.markReportEmailCaptured(store.shownErase);
    store.markReportEmailCaptured(store.shownErase);
    expect(store.getReportEmailCaptured()).toBe(true);
  });
});

describe('RoadmapStore — medication history (append-only change log)', () => {
  it('records started → dose_changed → switched → stopped, skipping identical re-saves', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    store.saveMedication('statin', 'atorvastatin', 20, 'mg', store.shownErase); // started
    store.saveMedication('statin', 'atorvastatin', 20, 'mg', store.shownErase); // identical → no row
    store.saveMedication('statin', 'atorvastatin', 40, 'mg', store.shownErase); // dose_changed
    store.saveMedication('statin', 'rosuvastatin', 10, 'mg', store.shownErase); // switched
    store.saveMedication('statin', 'none', null, null, store.shownErase);       // stopped
    await store.flush();

    const file = readCloudFile(cloud);
    const history = file.medicationHistory.filter((h) => h.medicationKey === 'statin');
    // The merge unions history by id (uuid sort), so assert content, not order.
    expect(history.map((h) => h.changeType).sort()).toEqual([
      'dose_changed',
      'started',
      'stopped',
      'switched',
    ]);

    const started = history.find((h) => h.changeType === 'started')!;
    expect(started.id).toBeTruthy();
    expect(started.drugName).toBe('atorvastatin');
    expect(started.doseValue).toBe(20);
    expect(started.doseUnit).toBe('mg');
    expect(started.updatedAt).toBeTruthy(); // effective timestamp

    // Current state reflects the last save; history kept every step.
    const current = file.medications.find((m) => m.medicationKey === 'statin');
    expect(current?.drugName).toBe('none');
  });

  it('US-06 AC4: projects saved changes after reload without inventing legacy events', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    store.saveMedication('statin', 'atorvastatin', 20, 'mg', store.shownErase);
    store.saveMedication('statin', 'atorvastatin', 40, 'mg', store.shownErase);
    store.saveMedication('statin', 'rosuvastatin', 10, 'mg', store.shownErase);
    store.saveMedication('statin', 'none', undefined, undefined, store.shownErase);
    await store.flush();
    const reloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    const before = readCloudFile(cloud);
    expect(medicationChanges(reloaded.file.medicationHistory).map(h => h.changeType).sort()).toEqual([
      'dose_changed', 'started', 'stopped', 'switched',
    ]);
    for (const event of medicationChanges(reloaded.file.medicationHistory)) {
      const saved = before.medicationHistory.find(h => h.id === event.id)!;
      expect(event.recordedAt).toBe(saved.updatedAt);
      expect(event.drugName).toBe(saved.drugName);
    }
    expect(readCloudFile(cloud)).toEqual(before);
  });

  it('US-06 AC4: keeps legacy and unknown events in the file without fabricating annotations', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    store.saveMedication('statin', 'atorvastatin', 20, 'mg', store.shownErase);
    await store.flush();
    const file = readCloudFile(cloud);
    const row = file.medicationHistory[0];
    file.medicationHistory.push({ ...row, id: 'legacy', changeType: undefined });
    file.medicationHistory.push({ ...row, id: 'invalid-date', updatedAt: '!invalid' });
    file.medicationHistory.push({ ...row, id: 'invalid-drug', drugName: 55 as unknown as string });
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 10 });
    const reloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    expect(medicationChanges(reloaded.file.medicationHistory).map(h => h.id)).toEqual([row.id]);
    expect(readCloudFile(cloud).medicationHistory).toHaveLength(4);
  });

  it('does not record transitions between non-taking statuses (not_yet ↔ not_tolerated)', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    store.saveMedication('ezetimibe', 'not_yet', null, null, store.shownErase);
    store.saveMedication('ezetimibe', 'not_tolerated', null, null, store.shownErase);
    store.saveMedication('ezetimibe', 'none', null, null, store.shownErase);
    await store.flush();

    expect(readCloudFile(cloud).medicationHistory).toEqual([]);
  });

  it('US-06 AC11: an escalation answer updates its current row but appends no history row', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    store.saveMedication('statin_escalation', 'yes', null, null, store.shownErase);
    store.saveMedication('statin_escalation', 'not_yet', null, null, store.shownErase);
    await store.flush();

    const file = readCloudFile(cloud);
    expect(file.medicationHistory).toEqual([]);
    expect(file.medications.find((m) => m.medicationKey === 'statin_escalation')?.drugName).toBe('not_yet');
  });

  it('US-06 AC11: an escalation row an earlier build wrote stays in the file but not in the history view', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    store.saveMedication('statin', 'atorvastatin', 20, 'mg', store.shownErase);
    await store.flush();
    const file = readCloudFile(cloud);
    const row = file.medicationHistory[0];
    file.medicationHistory.push({ ...row, id: 'old-escalation', medicationKey: 'glp1_escalation', drugName: 'not_yet', doseValue: null, doseUnit: null, changeType: 'stopped' });
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 10 });
    const reloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    expect(medicationChanges(reloaded.file.medicationHistory).map(h => h.id)).toEqual([row.id]);
    expect(readCloudFile(cloud).medicationHistory).toHaveLength(2);
  });

  it('history survives a reload (rides the sync loop, merged by id union)', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    store.saveMedication('statin', 'atorvastatin', 20, 'mg', store.shownErase);
    await store.flush();

    const reloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    reloaded.saveMedication('statin', 'atorvastatin', 40, 'mg', reloaded.shownErase);
    await reloaded.flush();

    const history = readCloudFile(cloud).medicationHistory;
    expect(history).toHaveLength(2);
    expect(history.map((h) => h.changeType).sort()).toEqual(['dose_changed', 'started']);
  });
});

describe('RoadmapStore — supplement history (append-only change log)', () => {
  it('records started on add and stopped on soft-delete; history rows are never removed', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    store.saveSupplement('microvitamin', 'MicroVitamin', 1, 'tablet', undefined, undefined, store.shownErase); // started
    store.saveSupplement('microvitamin', 'MicroVitamin', 1, 'tablet', undefined, undefined, store.shownErase); // identical → no row
    store.deleteSupplementApi('microvitamin', store.shownErase);                          // stopped (soft)
    store.deleteSupplementApi('microvitamin', store.shownErase);                          // already stopped → no row
    await store.flush();

    const file = readCloudFile(cloud);
    const history = file.supplementHistory.filter((h) => h.supplementKey === 'microvitamin');
    expect(history.map((h) => h.changeType).sort()).toEqual(['started', 'stopped']);
    expect(history.find((h) => h.changeType === 'stopped')?.status).toBe('stopped');

    // Soft-delete: the current-state row stays, flipped to stopped.
    const current = file.supplements.find((s) => s.supplementKey === 'microvitamin');
    expect(current?.status).toBe('stopped');
  });

  it('records dose_changed and restart (started) transitions', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    store.saveSupplement('omega3', 'Omega-3', 1000, 'mg', undefined, undefined, store.shownErase);  // started
    store.saveSupplement('omega3', 'Omega-3', 2000, 'mg', undefined, undefined, store.shownErase);  // dose_changed
    store.deleteSupplementApi('omega3', store.shownErase);                     // stopped
    store.saveSupplement('omega3', 'Omega-3', 2000, 'mg', undefined, undefined, store.shownErase);  // restart → started
    await store.flush();

    const history = readCloudFile(cloud).supplementHistory;
    expect(history.map((h) => h.changeType).sort()).toEqual([
      'dose_changed',
      'started',
      'started',
      'stopped',
    ]);
  });
});

describe('RoadmapStore — US-02 AC8: a blood pressure the wrong way up (review R7)', () => {
  it('answers invalid, not duplicate, and writes nothing; a taken slot is still a duplicate', async () => {
    // A systolic alone, as a record from before US-02 AC16 holds one: the store's own add refuses one now.
    const cloud = new MemoryCloud();
    const day = '2024-03-01T09:00:00.000Z';
    const seeded = createEmptyFile({ deviceId: 'seed', now: day });
    seeded.measurements.push(createMeasurement({ id: 'sys-alone', metricType: 'systolic_bp', value: 80, recordedAt: day, createdAt: day }));
    await new MemoryAdapter(cloud).write(ROADMAP_FILE_NAME, seeded, null);
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    expect(store.addMeasurement('diastolic_bp', 120, day, store.shownErase)).toEqual({ status: 'invalid' });
    expect(store.addMeasurement('systolic_bp', 130, day, store.shownErase)).toEqual({ status: 'duplicate' });
    expect(store.loadAllHistory().filter((m) => m.metricType === 'diastolic_bp')).toEqual([]);
  });

  it('US-02 AC16: half a blood pressure on a day holding neither is invalid, and writes nothing; a pair saves', async () => {
    const store = await RoadmapStore.create(new MemoryAdapter(new MemoryCloud()));
    const day = '2024-03-01T09:00:00.000Z';
    expect(store.addMeasurement('systolic_bp', 120, day, store.shownErase)).toEqual({ status: 'invalid' });
    expect(store.loadAllHistory()).toEqual([]);
    const pair = store.bulkSaveMeasurements([
      { metricType: 'systolic_bp', value: 120, recordedAt: day, source: 'manual' }, { metricType: 'diastolic_bp', value: 80, recordedAt: day, source: 'manual' },
    ], store.shownErase);
    expect(pair.saved.map((m) => [m.metricType, m.value])).toEqual([['systolic_bp', 120], ['diastolic_bp', 80]]);
  });
});

describe('RoadmapStore — deleted measurements stay deleted (no resurrection)', () => {
  // Regression: the BP-resurrection bug. The v1 guest→cloud resync in
  // HealthTool re-inserted the stale `health_roadmap_data` mirror's longitudinal
  // values via addMeasurement at TODAY's date whenever loadLatestMeasurements()
  // came back empty. Because the resurrected value lands on a DIFFERENT day than
  // the original (today vs the deletion's past date), it slips past the
  // one-active-per-(metric, day) slot guard and reappears as a phantom reading.
  // The fix gates that resync out of the local-first build (the store is the
  // single source of truth there). These tests pin the store-level invariants
  // the fix relies on.

  // Faithful model of the resync loop the fix removes from local-first:
  // re-insert each non-undefined longitudinal value from the legacy cache.
  function legacyResync(store: RoadmapStore, cachedInputs: Record<string, number | undefined>) {
    const FIELD_TO_METRIC: Record<string, string> = {
      weightKg: 'weight', waistCm: 'waist', systolicBp: 'systolic_bp', diastolicBp: 'diastolic_bp',
    };
    for (const [field, metric] of Object.entries(FIELD_TO_METRIC)) {
      const v = cachedInputs[field];
      if (v !== undefined) store.addMeasurement(metric, v, undefined, store.shownErase); // no recordedAt ⇒ today
    }
  }

  it('a corrected (deleted) BP value is not the active value, and only one active per slot survives', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    const past = '2024-03-01T09:00:00.000Z';
    // Both halves in one write (US-02 AC16).
    const [sys, dia] = store.bulkSaveMeasurements([
      { metricType: 'systolic_bp', value: 128, recordedAt: past, source: 'manual' }, { metricType: 'diastolic_bp', value: 82, recordedAt: past, source: 'manual' },
    ], store.shownErase).saved;
    expect([sys.metricType, dia.metricType]).toEqual(['systolic_bp', 'diastolic_bp']);

    // User corrects the systolic reading → the original flips to entered-in-error.
    store.correctValue(sys.id, 130, store.shownErase);
    await store.flush();

    const file = readCloudFile(cloud);
    const activeSys = file.measurements.filter((m) => m.metricType === 'systolic_bp' && m.status === 'active');
    expect(activeSys).toHaveLength(1);
    expect(activeSys[0].value).toBe(130); // the correction, not the original 128
  });

  it('legacy resync of a stale cache WOULD resurrect a deleted value at today (proves the mechanism)', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    // BP was entered on a past date then deleted (corrected away to the point the
    // user expects it gone). Here we model a clean store with NO BP at all.
    // The stale legacy cache still holds the mirrored latest inputs.
    const staleCache = { systolicBp: 199, diastolicBp: 111 };

    // This is the path the fix REMOVES for local-first. Running it re-adds a weight at today. A blood pressure no
    // longer lands this way at all: it adds one half at a time, and a half alone is refused (US-02 AC16).
    legacyResync(store, { ...staleCache, weightKg: 99 });
    await store.flush();

    const active = (metric: string) => readCloudFile(cloud).measurements.filter((m) => m.metricType === metric && m.status === 'active');
    const today = localDay(new Date());
    expect(active('weight')).toHaveLength(1);
    expect(active('weight')[0].value).toBe(99);
    expect(active('weight')[0].recordedAt.slice(0, 10)).toBe(today); // landed at today — the bug
    expect(active('systolic_bp')).toEqual([]);
  });

  it('a deletion (entered-in-error) survives a merge against a stale copy that still has it active', async () => {
    // The merge-engine guarantee the fix leans on: status is monotonic, so a
    // delete seen by one copy is never undone by a stale copy that still shows
    // the row active. This holds for BP AND a second metric (weight).
    const cloud = new MemoryCloud();
    const deviceA = await RoadmapStore.create(new MemoryAdapter(cloud));

    const past = '2024-03-01T09:00:00.000Z';
    const [bpRow] = deviceA.bulkSaveMeasurements([
      { metricType: 'systolic_bp', value: 140, recordedAt: past, source: 'manual' }, { metricType: 'diastolic_bp', value: 90, recordedAt: past, source: 'manual' },
    ], deviceA.shownErase).saved; // both halves in one write (US-02 AC16)
    const bp = { status: 'inserted' as const, row: bpRow };
    const wt = deviceA.addMeasurement('weight', 90, past, deviceA.shownErase);
    await deviceA.flush();

    // Device B loads the same cloud (now both rows are active on B too).
    const deviceB = await RoadmapStore.create(new MemoryAdapter(cloud));

    // Device A deletes both (correction flips the originals to entered-in-error).
    if (bp.status === 'inserted') deviceA.correctValue(bp.row.id, 138, deviceA.shownErase);
    if (wt.status === 'inserted') deviceA.correctValue(wt.row.id, 88, deviceA.shownErase);
    await deviceA.flush();

    // Device B (which still had them active) now flushes → read-merge-write.
    // The monotonic entered-in-error must win: the deleted originals stay dead.
    await deviceB.flush();

    const file = readCloudFile(cloud);
    const origBp = file.measurements.find((m) => bp.status === 'inserted' && m.id === bp.row.id);
    const origWt = file.measurements.find((m) => wt.status === 'inserted' && m.id === wt.row.id);
    expect(origBp?.status).toBe('entered-in-error');
    expect(origWt?.status).toBe('entered-in-error');
    // And exactly one active row remains per slot (the corrected value).
    expect(file.measurements.filter((m) => m.metricType === 'systolic_bp' && m.status === 'active')).toHaveLength(1);
    expect(file.measurements.filter((m) => m.metricType === 'weight' && m.status === 'active')).toHaveLength(1);
  });
});

describe('RoadmapStore — screening current state (LWW singleton)', () => {
  it('persists a screening across a flush → reload round-trip', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    store.saveScreening('colorectal_method', 'colonoscopy', store.shownErase);
    store.saveScreening('prostate_psa_value', '1.2', store.shownErase); // numeric key → parsed to a number
    await store.flush();

    // A fresh store over the SAME cloud = the user returning / a second device.
    const reloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    const rows = reloaded.loadLatestMeasurements().screenings;
    const byKey = Object.fromEntries(rows.map((r) => [r.screeningKey, r.value]));
    expect(byKey.colorectal_method).toBe('colonoscopy');
    expect(byKey.prostate_psa_value).toBe('1.2');
  });

  it('stamps the sync clock so the change wins merge against an empty remote', async () => {
    // The data-loss bug: saveScreening mutated file.screenings but never bumped
    // lamport/updatedAt, so it stayed lamport:0 like the fresh remote and
    // pickNewer could discard it on the next merge. Two devices, one cloud:
    // device A's screening must NOT be lost when it syncs against device B's
    // empty (but already-flushed, so version-ahead) copy.
    const cloud = new MemoryCloud();

    // Device B initialises the cloud file first (empty screenings, lamport:0).
    const deviceB = await RoadmapStore.create(new MemoryAdapter(cloud));
    await deviceB.flush();

    // Device A picks a screening, then syncs into the existing cloud file.
    const deviceA = await RoadmapStore.create(new MemoryAdapter(cloud));
    deviceA.saveScreening('colorectal_method', 'fit', deviceA.shownErase);
    await deviceA.flush();

    const cloudFile = readCloudFile(cloud);
    expect((cloudFile.screenings as unknown as Record<string, unknown>).colorectalMethod).toBe('fit');
    expect(cloudFile.screenings.lamport).toBeGreaterThan(0);

    // Device B re-reads the cloud — it must see device A's pick, not its own empty copy.
    const deviceBReloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    const rows = deviceBReloaded.loadLatestMeasurements().screenings;
    expect(rows.find((r) => r.screeningKey === 'colorectal_method')?.value).toBe('fit');
  });

  it('last write wins for repeated edits to the same screening key', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));

    store.saveScreening('colorectal_method', 'fit', store.shownErase);
    store.saveScreening('colorectal_method', 'colonoscopy', store.shownErase);
    await store.flush();

    const reloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    const rows = reloaded.loadLatestMeasurements().screenings;
    const matches = rows.filter((r) => r.screeningKey === 'colorectal_method');
    expect(matches).toHaveLength(1); // singleton — no duplicate rows
    expect(matches[0].value).toBe('colonoscopy');
  });
});

// US-10 AC6: the profile and the screening answers used to merge as whole
// objects, so a stale device's edit to one field put back its old copy of every
// other. Two stores over one cloud, the cloud record from before field stamps.
describe('RoadmapStore — profile and screenings merge field by field (US-10 AC6)', () => {
  const EARLIER = '2026-09-25T10:00:00.000Z';
  const LATER = '2026-09-25T10:00:05.000Z';

  /** Two devices open on one record written before field stamps. */
  async function twoDevices(): Promise<[MemoryCloud, RoadmapStore, RoadmapStore]> {
    const cloud = new MemoryCloud();
    const file = createEmptyFile({ deviceId: 'dev_seed', now: '2026-09-18T00:00:00.000Z' });
    file.profile = { ...file.profile, sex: 'male', heightCm: 178, birthYear: 1971, unitSystem: 'si', lamport: 1 };
    await new MemoryAdapter(cloud).write(ROADMAP_FILE_NAME, file, null);
    vi.setSystemTime(new Date(EARLIER));
    return [cloud, await RoadmapStore.create(new MemoryAdapter(cloud)), await RoadmapStore.create(new MemoryAdapter(cloud))];
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('B saves a height, then stale A saves a birth year and switches units: the cloud keeps all three', async () => {
    const [cloud, a, b] = await twoDevices();
    b.saveChangedMeasurements({ heightCm: 180 }, { heightCm: 178 }, b.shownErase);
    await b.flush();

    vi.setSystemTime(new Date(LATER));
    a.saveChangedMeasurements({ birthYear: 1972, unitSystem: 'conventional' }, { birthYear: 1971, unitSystem: 'si' }, a.shownErase);
    await a.flush();

    expect(readCloudFile(cloud).profile).toMatchObject({ sex: 'male', heightCm: 180, birthYear: 1972, unitSystem: 'conventional' });
    expect(a.getPrefillInputs()).toMatchObject({ heightCm: 180, birthYear: 1972 });
  });

  it('a stale device marking the email step done does not put back the old height', async () => {
    const [cloud, a, b] = await twoDevices();
    b.saveChangedMeasurements({ heightCm: 180 }, { heightCm: 178 }, b.shownErase);
    await b.flush();

    vi.setSystemTime(new Date(LATER));
    a.markReportEmailCaptured(a.shownErase);
    await a.flush();

    expect(readCloudFile(cloud).profile).toMatchObject({ heightCm: 180, reportEmailCaptured: true });
  });

  it('two devices answer different screening questions: the cloud keeps both answers', async () => {
    const [cloud, a, b] = await twoDevices();
    a.saveScreening('colorectal_method', 'fit_annual', a.shownErase);
    await a.flush();

    vi.setSystemTime(new Date(LATER));
    b.saveScreening('breast_frequency', 'annual', b.shownErase);
    await b.flush();

    const reloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    const answers = Object.fromEntries(reloaded.loadLatestMeasurements().screenings.map((r) => [r.screeningKey, r.value]));
    expect(answers).toEqual({ colorectal_method: 'fit_annual', breast_frequency: 'annual' });
  });
});

describe('RoadmapStore — latest value per metric drives the plan (US-07 AC4)', () => {
  // Regression: loadLatestMeasurements() returned EVERY active row, so the
  // consumers that reduce to one row per metric (effectiveInputs, the
  // "Previous:" labels, the chat's guest context) read whichever row happened
  // to come first — insertion order on one device, uuid order after a merge.
  // A backfilled 2024 LDL then drove the plan over the 2026 one.
  const OLD = '2024-01-10T00:00:00.000Z';
  const NEW = '2026-08-10T00:00:00.000Z';

  function ldlRows(store: RoadmapStore) {
    return store.loadLatestMeasurements().previousMeasurements.filter((m) => m.metricType === 'ldl');
  }

  /** The backfilled 2024 row inserted FIRST, the 2026 one second. */
  async function storeWithBackfilledLdl(cloud = new MemoryCloud()) {
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    store.addMeasurement('ldl', 3.5, OLD, store.shownErase);
    store.addMeasurement('ldl', 1.8, NEW, store.shownErase);
    return store;
  }

  it('single device: a backfilled older LDL never outranks the newest one', async () => {
    const cloud = new MemoryCloud();
    const store = await storeWithBackfilledLdl(cloud);

    // Before any flush the file is in insertion order, so the backfilled row
    // came first — the deterministic form of the bug.
    expect(ldlRows(store)).toEqual([expect.objectContaining({ value: 1.8 })]);

    await store.flush();
    const reloaded = await RoadmapStore.create(new MemoryAdapter(cloud));
    expect(ldlRows(reloaded)).toEqual([expect.objectContaining({ value: 1.8 })]);
  });

  it('after a two-device merge the newest LDL still wins (uuid order is arbitrary)', async () => {
    const cloud = new MemoryCloud();
    const deviceA = await RoadmapStore.create(new MemoryAdapter(cloud));
    deviceA.addMeasurement('ldl', 3.5, OLD, deviceA.shownErase);
    await deviceA.flush();

    const deviceB = await RoadmapStore.create(new MemoryAdapter(cloud));
    deviceB.addMeasurement('ldl', 1.8, NEW, deviceB.shownErase);
    await deviceB.flush();

    // Both rows are now in the cloud, ordered by the merge's uuid sort.
    const merged = await RoadmapStore.create(new MemoryAdapter(cloud));
    expect(readCloudFile(cloud).labValues.filter((row) => row.metricName === 'ldl' && row.core)).toHaveLength(2);
    const rows = ldlRows(merged);
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBe(1.8);
  });

  it('feeds the byok chat snapshot the newest value (measurementsToInputs building block)', async () => {
    const store = await storeWithBackfilledLdl();

    const inputs = measurementsToInputs(store.loadLatestMeasurements().previousMeasurements);
    expect(inputs.ldlC).toBe(1.8);
  });
});

describe('RoadmapStore — moving a blood test (US-04 AC5)', () => {
  it('previews without writing, moves as previewed, and refuses a stale preview as changed', async () => {
    const cloud = new MemoryCloud();
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    store.addMeasurement('ldl', 3.2, '2024-03-12T00:00:00.000Z', store.shownErase);
    store.addMeasurement('weight', 82, '2024-03-12T00:00:00.000Z', store.shownErase);
    await store.flush();
    const before = JSON.stringify(readCloudFile(cloud));

    const plan = store.previewMove('2024-03-12', '2024-02-21');
    if (!('rows' in plan)) throw new Error(plan.message);
    expect(plan.rows.map((r) => 'metricName' in r && r.core && r.metricName)).toEqual(['ldl']);
    await store.flush();
    expect(JSON.stringify(readCloudFile(cloud))).toBe(before);

    expect(store.moveBloodTest('2024-03-12', '2024-02-21', ['not-the-row'], {}, store.shownErase)).toEqual({ status: 'changed' });
    expect(store.moveBloodTest('2024-03-12', '2024-02-21', plan.rows.map((r) => r.id), {}, store.shownErase)).toEqual({ status: 'ok' });
    await store.flush();
    const active = toOldShape(readCloudFile(cloud)).measurements.filter((m) => m.status === 'active');
    expect(active.map((m) => `${m.metricType}@${m.recordedAt.slice(0, 10)}`).sort()).toEqual(['ldl@2024-02-21', 'weight@2024-03-12']);
  });

  it('answers a refused day as invalid, with the refusal', async () => {
    const store = await RoadmapStore.create(new MemoryAdapter());
    const added = store.addMeasurement('ldl', 3.2, '2024-03-12T00:00:00.000Z', store.shownErase);
    if (added.status !== 'inserted') throw new Error(added.status);
    const outcome = store.moveBloodTest('2024-03-12', '2024-03-12', [added.row.id], {}, store.shownErase);
    expect(outcome.status).toBe('invalid');
    expect(outcome.status === 'invalid' && outcome.refusal.reason).toBe('same-day');
  });
});
