import type { MetricType } from './units';

/** What a row opens: a core metric, the blood pressure, or a lab test's series (`labSlotKey`). */
export type ValueSubject = { kind: 'core'; metric: MetricType } | { kind: 'bp' } | { kind: 'lab'; seriesKey: string };

/** The lab eGFR's series key (`labSlotKey`): its own row, page and correction (US-73 AC7). */
export const LAB_EGFR = 'egfr';
export const egfrSourceLabels = { lab: 'Lab result', calculated: 'Calculated' } as const;

/** The page the eGFR row opens: the lab eGFR's when the value is the lab's and the record holds that
 *  series, else creatinine's. */
export const egfrSubject = (lab: boolean, labEgfrHeld: boolean): ValueSubject =>
  (lab && labEgfrHeld ? { kind: 'lab', seriesKey: LAB_EGFR } : { kind: 'core', metric: 'creatinine' });
