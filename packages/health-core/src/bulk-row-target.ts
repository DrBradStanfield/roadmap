import { bloodTestKeyOf } from './blood-tests';
import { labNameForUnit } from './lab-catalog';
import type { BloodMetric } from './roadmap-file';

// Import review and the write must agree on each row's slot and outcome.
type TargetedRow =
  | { kind: 'measurement'; metricType: string; source: string }
  | { kind: 'lab'; metricName: string; unit: string; source: string };

// Imported lab creatinine may be urine. Manual creatinine is a blood value.
// A count in a share unit takes the share's key.
export function bulkRowTarget(row: TargetedRow): { named: BloodMetric | null; asLab: boolean; metric: string; slot: 'measurement' | 'lab' } {
  const named = row.kind === 'lab' ? bloodTestKeyOf(row.metricName) : null;
  const asLab = row.kind === 'lab' && (!named || (named === 'creatinine' && row.source !== 'manual'));
  const metric = row.kind === 'measurement' ? row.metricType : asLab ? labNameForUnit(row.metricName, row.unit) : named!;
  return { named, asLab, metric, slot: asLab ? 'lab' : 'measurement' };
}

export type BulkRowOutcome = 'written' | 'skipped' | 'refused';

/** Call `settle` once per completed row, including the last. */
export function outcomeLog(counts: () => { saved: number; skipped: number }): { outcomes: BulkRowOutcome[]; settle: () => void } {
  const outcomes: BulkRowOutcome[] = [];
  let before = { saved: 0, skipped: 0 };
  return {
    outcomes,
    settle: () => {
      const now = counts();
      outcomes.push(now.saved > before.saved ? 'written' : now.skipped > before.skipped ? 'skipped' : 'refused');
      before = now;
    },
  };
}
