// US-07 AC30, US-32 AC41: `read_record` marks `current` on the rows `get_plan` counts, and the plan's
// blood pressure is the newest complete reading, so a newer lone half is not current.
import { describe, expect, it } from 'vitest';
import { createEmptyFile, createMeasurement } from './roadmap-file';
import { redactRecord } from './mcp-read-tools';
import { computePlan } from './plan';

const NOW = '2026-10-30T12:00:00.000Z';

function fileWith(rows: Array<[string, number, string]>) {
  const file = createEmptyFile({ deviceId: 'bp_read', now: NOW });
  Object.assign(file.profile, { sex: 'male', heightCm: 180, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
  file.measurements = rows.map(([metricType, value, day], i) => createMeasurement({
    id: `m${i}`, metricType, value, recordedAt: `${day}T08:00:00.000Z`, createdAt: `${day}T08:00:00.000Z`,
  }));
  return file;
}
const currentIds = (file: ReturnType<typeof fileWith>) => redactRecord(file).measurements.filter((m) => m.current).map((m) => m.id).sort();

describe('read_record `current` follows the plan\'s blood pressure (US-07 AC30)', () => {
  it('US-07 AC30: the newest complete day\'s two rows are current, a newer lone half is not', () => {
    const file = fileWith([['systolic_bp', 150, '2026-10-26'], ['diastolic_bp', 95, '2026-10-26'], ['systolic_bp', 118, '2026-10-28']]);
    expect(currentIds(file)).toEqual(['m0', 'm1']);
    expect(computePlan(file, new Date(NOW)).currentRows.map((r) => r.id).sort()).toEqual(['m0', 'm1']);
  });

  it('US-07 AC30: halves from different days: no blood pressure row is current', () => {
    expect(currentIds(fileWith([['systolic_bp', 150, '2026-10-26'], ['diastolic_bp', 95, '2026-10-27'], ['weight', 80, '2026-10-27']]))).toEqual(['m2']);
  });
});
