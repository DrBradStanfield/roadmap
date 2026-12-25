import { isOfferedRef } from './import-review';
import type { RoadmapFile } from './roadmap-file';
import { inFlight, type UploadState } from './upload-flow';
import { planIsEmpty, uploadSavePlan } from './upload-plan';
import type { UploadReview } from './upload-review';
import { resultQuestion, SCREENING_BOX_TEXT, type ResultQuestion, type ScreeningPerson } from './upload-screening';
import { declineLabel, UPLOAD_TEXT } from './upload-text';
import { documentDateLine, saveLabel } from './upload-view';

export interface ScreeningLine { lead: string; type: string; tail: string; checked: boolean; disabled: boolean; result: ResultQuestion | null }
// Uploaded Markdown in letter text and previews must be shown as text only, never as HTML.
export interface ListPage { save: string; close: string; letters: Array<{ fileId: string; text: string; preview: string; pickerLine: string; screening?: ScreeningLine; line?: string }> }

export const letterPreview = (text: string): string => (text.length > 300 ? `${text.slice(0, 300)}...` : text);

// Use the same review and cloud connection as the save plan. Without the person, no screening box appears.
export function uploadListPage(s: UploadState, record: RoadmapFile, now: string, review: UploadReview, cloudConnected: boolean, person?: ScreeningPerson): ListPage {
  const plan = uploadSavePlan(s, record, now, review, cloudConnected, person);
  const offered = review.classification.values.some((v) => isOfferedRef(v.ref) && (v.group === 'sure' || v.group === 'unsure' || v.group === 'waiting'));
  return {
    save: saveLabel(s, plan),
    close: s.phase === 'done' ? UPLOAD_TEXT.done : inFlight(s) || offered || !planIsEmpty(plan) || ('inbox' in s && s.inbox) ? declineLabel(s) : UPLOAD_TEXT.close,
    letters: plan.documents.map(({ fileId, fields, screening: box, line }) => ({
      fileId, text: fields.contentMd, preview: letterPreview(fields.contentMd),
      pickerLine: fields.documentDate === null ? UPLOAD_TEXT.setDate : documentDateLine(fields.documentDate),
      ...(box ? { screening: { lead: SCREENING_BOX_TEXT.lead, type: box.type, tail: SCREENING_BOX_TEXT.tail(box.date), checked: !!box.date && box.ticked, disabled: !box.date, result: resultQuestion(box) } } : {}), ...(line || (box?.result === null && box.hint) ? { line: line ?? box!.hint } : {}),
    })),
  };
}
