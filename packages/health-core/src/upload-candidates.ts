import { isCoreRef, offeredValues, type ClassifiedValue, type OfferedValue } from './import-review';
import { cellRange, isCellMetric } from './cell-unit';
import { rangeFault, type MetricType } from './units';
import type { TypedText } from './upload-choices';
import type { UploadState } from './upload-flow';
import { readFiles, reviewAt, type UploadReview } from './upload-review';

export type RowFault =
  | { kind: 'typed'; text: string }
  | { kind: 'range'; metric: MetricType; fault: 'above' | 'below' }
  | { kind: 'refused'; message: string };

export interface Candidate {
  // `file` indexes `review.labFiles`.
  file: number; fileId: string; ref: string; at: OfferedValue; v: ClassifiedValue;
  ticked: boolean; typed: TypedText | null; edit: number | undefined;
  // Core values are in SI. Null while the row holds typed text.
  candidate: number | null;
  fault: RowFault | null; selected: boolean; refused: boolean; blocks: boolean;
}

// A copy never replaces. Replace lives on the reading that holds the slot.
const keptConflict = (review: UploadReview, v: ClassifiedValue) =>
  v.group === 'unsure' && v.reasons.includes('conflict') && (!!v.copy || !reviewAt(review.labFiles, v.file).replacing.includes(v.ref));

// Never save a future reading, whatever is done to its number.
const undatable = (v: ClassifiedValue) => v.group === 'notSaved' && (v.reason === 'futureDay' || v.reason === 'futureCoreDay');

function faultOf(at: OfferedValue, v: ClassifiedValue, typed: TypedText | null, candidate: number | null): RowFault | null {
  if (typed) return { kind: 'typed', text: typed.text };
  if (candidate === null) return null;
  const metric = at.kind === 'core' && isCellMetric(at.value.metric) ? at.value.metric : null;
  const range = metric && rangeFault(cellRange(metric, 'si'), candidate);
  if (metric && range) return { kind: 'range', metric, fault: range };
  // A pair the wrong way up can fail even when each half is in range.
  // A copy carries its winner's refusal.
  if (v.sent && !v.writes && v.group === 'unsure' && v.reasons.includes('outOfRange') && v.refusal && 'measurement' in v.refusal) {
    return { kind: 'refused', message: v.refusal.measurement.message };
  }
  return null;
}

// Picked order, then extraction order.
export function candidates(review: UploadReview, s: UploadState): Candidate[] {
  const reads = new Map(readFiles(s).map((f) => [f.id, f.status]));
  const classified = new Map(review.classification.values.map((v) => [`${v.file}:${v.ref}`, v]));
  return review.labFiles.flatMap((lab, file) => {
    const st = reads.get(lab.fileId);
    if (!st) return [];
    return offeredValues(st.extraction).flatMap((at): Candidate[] => {
      const v = classified.get(`${file}:${at.ref}`);
      if (!v) return [];
      const typed = st.choices.typed?.[at.ref] ?? null;
      const edit = st.choices.edits[at.ref];
      const candidate = typed ? null : edit ?? (at.kind === 'core' ? at.value.valueSI : at.value.value);
      const ticked = lab.ticked.includes(at.ref);
      const fault = faultOf(at, v, typed, candidate);
      const selected = ticked && !keptConflict(review, v) && !undatable(v);
      // `refused` skips a core value while Save writes the rest. A lab's refusal stays separate.
      const refused = !typed && selected && fault !== null && isCoreRef(at.ref);
      return [{ file, fileId: lab.fileId, ref: at.ref, at, v, ticked, typed, edit, candidate, fault, selected, refused, blocks: !!typed }];
    });
  });
}
