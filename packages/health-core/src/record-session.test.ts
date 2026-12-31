/**
 * What the open record counts as a change (US-34 AC3, US-09 AC23, US-16
 * AC2a). The widget's live-refresh tests pin the same rules through the store.
 */
import { describe, expect, it } from 'vitest';
import { eraseIdentityOf } from './record-session';
import { contentOf, visibleContentOf } from './record-session-content';
import { countedScreenings } from './file-inputs';
import { saveRecordScreening } from './record-writes';
import { recordScreeningTest, retractScreeningTest, screeningHistory } from './screening-history';
import { mergeFiles } from './merge';
import { CURRENT_SCHEMA_VERSION, createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';

const ctx = { deviceId: 'd', now: '2026-10-21T00:00:00.000Z' };
const row = (id: string) =>
  createMeasurement({ id, metricType: 'weight', value: 70, recordedAt: `2026-10-0${id.length}`, createdAt: ctx.now });

function file(ids: string[] = []): RoadmapFile {
  const f = createEmptyFile(ctx);
  f.measurements.push(...ids.map(row));
  return f;
}

describe('contentOf', () => {
  it('ignores the file clocks, and sees a row (US-34)', () => {
    const a = file(['a']);
    const b = structuredClone(a);
    b.meta.updatedAt = '2027-01-01T00:00:00.000Z';
    b.meta.lamport = 9;
    expect(contentOf(b)).toBe(contentOf(a));
    expect(contentOf(file(['a', 'bb']))).not.toBe(contentOf(a));
  });

  it('sees row order, unlike visibleContentOf (US-34 AC3)', () => {
    const a = file(['a', 'bb']);
    const b = file(['bb', 'a']);
    expect(contentOf(b)).not.toBe(contentOf(a));
    expect(visibleContentOf(b)).toBe(visibleContentOf(a));
  });
});

describe('visibleContentOf', () => {
  it('leaves out row clocks, the erase list and the schema version (US-34 AC3, US-09 AC23)', () => {
    const a = file(['a']);
    const b = structuredClone(a);
    b.erasedRows = { fromEpoch: 1, ids: ['gone'] };
    b.schemaVersion = CURRENT_SCHEMA_VERSION;
    expect(visibleContentOf(b)).toBe(visibleContentOf(a));
    // A merge with an empty copy changes nothing a person sees.
    expect(visibleContentOf(mergeFiles(a, createEmptyFile(ctx), ctx))).toBe(visibleContentOf(a));
  });

  it('leaves out a medication row’s own clocks, and sees a changed dose (US-34 AC3)', () => {
    // The same row under other clocks: nothing a person sees has changed.
    const a = file();
    a.medications.push({ id: 'm1', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg', updatedAt: ctx.now, lamport: 1 });
    const b = structuredClone(a);
    Object.assign(b.medications[0], { updatedAt: '2026-10-22T00:00:00.000Z', lamport: 42 });
    expect(visibleContentOf(b)).toBe(visibleContentOf(a));
    b.medications[0].doseValue = 40;
    expect(visibleContentOf(b)).not.toBe(visibleContentOf(a));
  });

  it('sees an answer start to count when the list of tests decides it (US-34 AC3)', () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 20, 0, minute)).toISOString();
    const test = (date: string) => ({ screening: 'breast' as const, method: 'annual', date, result: 'abnormal' });
    const answered = saveRecordScreening(recordScreeningTest(file(), test('2026-01'), at(3)), 'breast_followup_status', 'completed', at(4));
    // A later test is added and removed, so the first test's date is saved again after its follow-up.
    const added = recordScreeningTest(answered, test('2026-12'), at(10));
    const counts = retractScreeningTest(added, 'breast', screeningHistory(added, 'breast')[0].id, at(11));
    const not = structuredClone(counts);
    not.screenings.fieldStamps!.breastFollowupStatus!.updatedAt = at(0);
    const status = (f: RoadmapFile) => countedScreenings(f.screenings, f.screeningHistory).breastFollowupStatus;
    expect([status(counts), status(not)]).toEqual(['completed', null]);
    expect(visibleContentOf(counts)).not.toBe(visibleContentOf(not));
  });

  it('sees an erase that leaves an empty record empty (US-16 AC2a)', () => {
    const before = file();
    const after = structuredClone(before);
    after.meta.eraseEpoch = 1;
    after.meta.erasedAt = '2026-10-21T00:00:00.001Z';
    expect(visibleContentOf(after)).not.toBe(visibleContentOf(before));
    expect(contentOf(after)).not.toBe(contentOf(before));
  });
});

describe('eraseIdentityOf', () => {
  it('moves with the epoch and with a later erase at the same epoch (US-16 AC2a)', () => {
    const a = file();
    const b = structuredClone(a);
    b.meta.eraseEpoch = 1;
    const c = structuredClone(b);
    c.meta.erasedAt = '2026-10-21T00:00:00.001Z';
    expect(new Set([a, b, c].map(eraseIdentityOf)).size).toBe(3);
    expect(eraseIdentityOf(file(['a']))).toBe(eraseIdentityOf(a));
  });
});
