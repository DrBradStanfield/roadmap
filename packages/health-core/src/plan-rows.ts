import type { MetricType } from './units';

/** A lab seriesKey is its labSlotKey. */
export type ValueSubject = { kind: 'core'; metric: MetricType } | { kind: 'bp' } | { kind: 'lab'; seriesKey: string };

export const LAB_EGFR = 'egfr';
export const egfrSourceLabels = { lab: 'Lab result', calculated: 'Calculated' } as const;

export const egfrSubject = (lab: boolean, labEgfrHeld: boolean): ValueSubject =>
  (lab && labEgfrHeld ? { kind: 'lab', seriesKey: LAB_EGFR } : { kind: 'core', metric: 'creatinine' });
