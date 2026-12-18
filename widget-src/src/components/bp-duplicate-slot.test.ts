// US-07 AC30: a day whose slots each hold two active rows (an unmerged or second-writer file) has one
// reading everywhere: each slot's winner by merge's own rule (`rowIsNewer`: later createdAt, then the
// larger id), so the plan, both clients' rows, the iPhone value page and read_record agree.
import { describe, expect, it } from 'vitest';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { computePlan } from '../../../packages/health-core/src/plan';
import { redactRecord } from '../../../packages/health-core/src/mcp-read-tools';
import { currentValueRows } from '../../../packages/health-core/src/blood-tests';
import { myData } from '../../../packages/health-core/src/record-rows';
import { metricHistory } from '../../../ios/engine/my-data-forms';
import { gradingOf, rowGradeContext } from '../../../packages/health-core/src/row-grade';
import { valueView } from '../storage/store-value-saves';
import { pressureRow } from './MyDataRows';

const NOW = '2026-10-21T12:00:00.000Z';

function record(): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'dup_slot', now: NOW });
  Object.assign(file.profile, { sex: 'male', heightCm: 180, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
  const row = (id: string, metricType: string, value: number, recordedAt: string, createdAt: string) =>
    createMeasurement({ id, metricType, value, recordedAt, createdAt });
  // The first pair is first in file order; the second was written later, the same day.
  file.measurements = [
    row('a-sys', 'systolic_bp', 118, '2026-10-02T07:00:00.000Z', '2026-10-02T07:00:00.000Z'),
    row('a-dia', 'diastolic_bp', 76, '2026-10-02T07:00:00.000Z', '2026-10-02T07:00:00.000Z'),
    row('b-sys', 'systolic_bp', 150, '2026-10-02T19:00:00.000Z', '2026-10-21T09:00:00.000Z'),
    row('b-dia', 'diastolic_bp', 95, '2026-10-02T19:00:00.000Z', '2026-10-21T09:00:00.000Z'),
  ];
  return file;
}

describe('a duplicate slot is one reading everywhere (US-07 AC30)', () => {
  it('US-07 AC30: plan, web row, iPhone row, iPhone value page and read_record all read 150/95', () => {
    const file = record();
    const plan = computePlan(file, new Date(NOW));
    expect(plan.inputs).toMatchObject({ systolicBp: 150, diastolicBp: 95 });
    expect(plan.currentRows.filter((r) => r.metricType.endsWith('_bp')).map((r) => r.id).sort()).toEqual(['b-dia', 'b-sys']);

    // The web grades its row in the full plan's context, as HealthTool builds it.
    const graded = rowGradeContext(gradingOf(file.profile, new Date(NOW)), plan.results);
    const web = pressureRow(currentValueRows(file).map(valueView) as ApiMeasurement[], { ...graded, unitOf: () => 'si' });
    expect(web).toMatchObject({ day: '2026-10-02', latest: '150/95' });

    const phone = myData(file, NOW).vitals.find((r) => r.metric === 'blood_pressure')!;
    expect(phone.latest).toMatchObject({ value: '150/95', day: '2026-10-02' });
    // The iPhone's record rows carry no grade (US-77).
    expect('status' in phone).toBe(false);

    const page = metricHistory(file, 'blood_pressure', NOW).rows.filter((r) => r.status === 'active');
    expect(page.map((r) => [r.value, r.current])).toEqual([['150/95', true]]);

    expect(redactRecord(file).measurements.filter((m) => m.current).map((m) => m.id).sort()).toEqual(['b-dia', 'b-sys']);
  });
});
