// Counts only: never include a file name, hash, or extracted content.
import type { UploadState } from './upload-flow';
import { UPLOAD_OUTCOME_MAX, type UploadOutcomeKey } from './upload-events';

// `failedFinal` counts files still failed at Save or Close. `known` counts files skipped as already held.
// `firstReadSeconds` measures whole seconds from the pick to the first read.
export type UploadUsageCounts = Partial<Record<Extract<UploadOutcomeKey, 'known' | 'failedFinal' | 'firstReadSeconds'>, number>>;

const cap = (n: number) => Math.min(Math.max(n, 0), UPLOAD_OUTCOME_MAX);

export function uploadUsageCounts(s: UploadState): UploadUsageCounts {
  if (s.phase === 'choosing') return {};
  const count = (stage: 'known' | 'failed') => cap(s.files.filter((f) => f.status.s === stage).length);
  const ms = s.firstRead === null ? NaN : Date.parse(s.firstRead) - Date.parse(s.started);
  return { known: count('known'), failedFinal: count('failed'), ...(Number.isFinite(ms) ? { firstReadSeconds: cap(Math.floor(ms / 1000)) } : {}) };
}
