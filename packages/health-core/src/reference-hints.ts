import { type MetricType, LIPID_TREATMENT_TARGETS } from './units';

const OPTIMAL_BELOW = { apob: LIPID_TREATMENT_TARGETS.apobGl, ldl: LIPID_TREATMENT_TARGETS.ldlMmol } as const;

/** The full plan's lipid target for this metric, if any. */
export function refLineFor(metric: MetricType): number | undefined {
  return metric === 'apob' || metric === 'ldl' ? OPTIMAL_BELOW[metric] : undefined;
}
