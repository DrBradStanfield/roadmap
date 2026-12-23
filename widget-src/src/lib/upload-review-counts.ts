// Send only counts and flags, never a test value, test name, unit or file.
import { notSavedGroups } from '@roadmap/health-core/import-review';
import { UPLOAD_OUTCOME_MAX, type UploadReviewKey } from '@roadmap/health-core/product-events';
import type { UploadState } from '@roadmap/health-core/upload-flow';
import { readFiles, type UploadReview } from '@roadmap/health-core/upload-review';

export function reviewCounts(review: UploadReview, s: UploadState, showAll: boolean, saved: boolean): Partial<Record<UploadReviewKey, number>> {
  const values = review.classification.values;
  const groupOf = new Map(values.map((v) => [`${review.labFiles[v.file]?.fileId}:${v.ref}`, v.group]));
  // Count cleared, edited, typed or replacement choices once per value,
  // by the group each value is in now.
  const changed = new Set<string>();
  for (const f of readFiles(s)) {
    const c = f.status.choices;
    const refs = [...Object.keys(c.ticks).filter((ref) => !c.ticks[ref]), ...Object.keys(c.edits), ...Object.keys(c.typed ?? {}), ...Object.keys(c.replace)];
    for (const ref of refs) changed.add(`${f.id}:${ref}`);
  }
  let changedSure = 0;
  let changedUnsure = 0;
  for (const id of changed) {
    const group = groupOf.get(id);
    if (group === 'sure') changedSure++;
    else if (group === 'unsure') changedUnsure++;
  }
  // showAll means the person opened "Show all". saved means the review ended in Save.
  // Omit zeros except for saved, which is always sent.
  const counts: Partial<Record<UploadReviewKey, number>> = {
    sure: values.filter((v) => v.group === 'sure').length, unsure: values.filter((v) => v.group === 'unsure').length,
    notSaved: notSavedGroups(values).total, showAll: Number(showAll), changedSure, changedUnsure,
  };
  return {
    ...Object.fromEntries(Object.entries(counts).filter(([, n]) => n).map(([k, n]) => [k, Math.min(n!, UPLOAD_OUTCOME_MAX)])),
    saved: Number(saved),
  };
}
